// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { createEntityDelta, databaseToInitialEntities } from '../shared/entities.mjs'
import { createEntityService } from './entityService.js'
import { createAppDataStore } from './appDataStore.js'
import { openDatabase } from './sqlite.js'

const openDatabases: ReturnType<typeof openDatabase>[] = []

function sampleDatabase() {
    return {
        language: 'en',
        futureSetting: { enabled: true, source: 'synthetic' },
        compactMode: false,
        characterOrder: [
            'char-a',
            { id: 'private-folder', name: 'Private', localOnly: true, data: ['char-hidden'] },
            'char-b',
        ],
        botPresets: [
            { id: 'preset-a', name: 'Alpha', model: 'model-a' },
            { id: 'preset-b', name: 'Beta', model: 'model-b' },
            { id: 'preset-c', name: 'Gamma', model: 'model-c' },
        ],
        plugins: [
            { id: 'plugin-large', name: 'large-memory', version: '3.0' },
            { id: 'plugin-small', name: 'small-memory', version: '3.0' },
        ],
        pluginStorageMeta: {
            large: { plugin: 'large-memory', updatedAt: 1 },
            small: { plugin: 'small-memory', updatedAt: 2 },
            legacy: { plugin: 'removed-plugin', updatedAt: 3 },
        },
        pluginCustomStorage: {
            large: { entries: ['large synthetic value'] },
            small: { entries: ['small synthetic value'] },
            legacy: { entries: ['unclassified synthetic value'] },
        },
        characters: [
            {
                chaId: 'char-a',
                name: 'Alpha',
                chatFolders: [
                    { id: 'folder-private', name: 'Private chat folder', localOnly: true },
                    { id: 'folder-open', name: 'Open chat folder' },
                ],
                chats: [
                    {
                        id: 'chat-private', name: 'Private chat', folderId: 'folder-private',
                        localLore: 'private synthetic body field',
                        message: [{ chatId: 'message-private', data: 'private synthetic body' }],
                    },
                    {
                        id: 'chat-open', name: 'Open chat', folderId: 'folder-open',
                        localLore: 'preserved synthetic body field',
                        message: [{ chatId: 'message-open', data: 'open synthetic body' }],
                    },
                ],
            },
            {
                chaId: 'char-hidden',
                name: 'Hidden',
                chats: [{
                    id: 'chat-hidden', name: 'Hidden chat',
                    message: [{ chatId: 'message-hidden', data: 'hidden synthetic body' }],
                }],
            },
            { chaId: 'char-b', name: 'Beta', chats: [] },
        ],
    }
}

function createHarness(seed = true) {
    const sqlite = openDatabase(':memory:')
    openDatabases.push(sqlite)
    const store = createAppDataStore(sqlite)
    if (seed) store.replaceFromProjection(sampleDatabase())
    return { store, service: createEntityService({ appDataStore: store }) }
}

function readValue(service: ReturnType<typeof createEntityService>, target: any, options = {}) {
    return service.read([target], options).entries[0].value
}

function operation(target: any, before: unknown, after: unknown) {
    return { target, changes: createEntityDelta(before, after, target) }
}

function captureError(callback: () => unknown) {
    try {
        callback()
    } catch (error) {
        return error as any
    }
    throw new Error('Expected callback to throw')
}

afterEach(() => {
    while (openDatabases.length > 0) openDatabases.pop()?.close()
})

describe('native entity service', () => {
    it('reads entity values with database metadata, merges independent edits, conflicts on stale fields, and accepts replay', () => {
        const { store, service } = createHarness()
        const target = { kind: 'settings' }
        const snapshot = service.read([target])
        const baseline = snapshot.entries[0].value

        expect(snapshot).toMatchObject({
            initialized: true,
            revision: expect.any(Number),
            etag: expect.any(String),
            updatedAt: expect.any(Number),
            entries: [{ target, value: baseline }],
        })

        const languageChange = operation(target, baseline, { ...baseline, language: 'ko' })
        service.apply({ operations: [languageChange] })

        const compactChange = operation(target, baseline, { ...baseline, compactMode: true })
        expect(service.apply({ operations: [compactChange] })).toMatchObject({ success: true, changed: true })
        expect(readValue(service, target)).toMatchObject({ language: 'ko', compactMode: true })

        const staleLanguageChange = operation(target, baseline, { ...baseline, language: 'ja' })
        expect(captureError(() => service.apply({ operations: [staleLanguageChange] })))
            .toMatchObject({ status: 409 })

        const revisionBeforeReplay = store.getState().revision
        expect(service.apply({ operations: [languageChange] }))
            .toMatchObject({ success: true, changed: false, revision: revisionBeforeReplay })
        expect(readValue(service, target).language).toBe('ko')
    })

    it('keeps unknown settings while applying a known setting edit', () => {
        const { store, service } = createHarness()
        const target = { kind: 'settings' }
        const before = readValue(service, target)
        const after = { ...before, language: 'fr' }

        service.apply({ operations: [operation(target, before, after)] })

        expect(readValue(service, target)).toEqual({ ...before, language: 'fr' })
        expect(store.getEntity(target).futureSetting).toEqual({ enabled: true, source: 'synthetic' })
    })

    it('edits, reorders, adds, and deletes collection items by ID', () => {
        const { service } = createHarness()
        const target = { kind: 'collection', field: 'botPresets' }
        const before = readValue(service, target)
        const after = [
            { ...before[2], name: 'Gamma updated' },
            { id: 'preset-d', name: 'Delta', model: 'model-d' },
            before[0],
        ]

        service.apply({ operations: [operation(target, before, after)] })

        expect(readValue(service, target)).toEqual(after)
    })

    it('applies character and chat metadata edits without replacing the hydrated chat body', () => {
        const { store, service } = createHarness()
        const target = { kind: 'character', id: 'char-a' }
        const before = readValue(service, target)
        const after = structuredClone(before)
        after.name = 'Alpha updated'
        after.chats.find((chat: any) => chat.id === 'chat-open').name = 'Open chat updated'

        service.apply({ operations: [operation(target, before, after)] })

        expect(readValue(service, target)).toMatchObject({
            chaId: 'char-a',
            name: 'Alpha updated',
            chats: expect.arrayContaining([expect.objectContaining({ id: 'chat-open', name: 'Open chat updated' })]),
        })
        expect(store.getChatState('char-a', 'chat-open')?.chat).toMatchObject({
            id: 'chat-open',
            name: 'Open chat updated',
            localLore: 'preserved synthetic body field',
            message: [{ chatId: 'message-open', data: 'open synthetic body' }],
        })
    })

    it('rolls back valid changes when another entity target or ID is invalid', () => {
        const { store, service } = createHarness()
        const settingsTarget = { kind: 'settings' }
        const settingsBefore = readValue(service, settingsTarget)
        const settingsAfter = { ...settingsBefore, language: 'ko' }
        const settingsOperation = operation(settingsTarget, settingsBefore, settingsAfter)
        const originalRevision = store.getState().revision

        const invalidTarget = captureError(() => service.apply({ operations: [
            settingsOperation,
            { target: { kind: 'collection', field: 'unknownCollection' }, changes: [] },
        ] }))
        expect(invalidTarget).toMatchObject({ status: 400 })
        expect(readValue(service, settingsTarget).language).toBe(settingsBefore.language)

        const characterTarget = { kind: 'character', id: 'char-a' }
        const characterBefore = readValue(service, characterTarget)
        const invalidCharacter = { ...characterBefore, chaId: 'different-id' }
        const invalidId = captureError(() => service.apply({ operations: [
            settingsOperation,
            operation(characterTarget, characterBefore, invalidCharacter),
        ] }))
        expect(invalidId).toMatchObject({ status: 400 })
        expect(readValue(service, settingsTarget).language).toBe(settingsBefore.language)
        expect(readValue(service, characterTarget)).toEqual(characterBefore)
        expect(store.getState().revision).toBe(originalRevision)
    })

    it('hides private folders, chats, and character order while preserving them across visible edits and plugin exclusions', () => {
        const { store, service } = createHarness()
        const options = {
            hideFolders: true,
            excludedPluginNames: ['large-memory'],
            excludeUnclassifiedPluginStorage: true,
        }
        const settingsTarget = { kind: 'settings' }
        const indexTarget = { kind: 'character-index' }
        const visibleCharacterTarget = { kind: 'character', id: 'char-a' }
        const hiddenCharacterTarget = { kind: 'character', id: 'char-hidden' }
        const pluginTarget = { kind: 'plugin-storage' }

        const settings = readValue(service, settingsTarget, options)
        const index = readValue(service, indexTarget, options)
        const character = readValue(service, visibleCharacterTarget, options)
        const hiddenCharacter = readValue(service, hiddenCharacterTarget, options)
        const pluginStorage = readValue(service, pluginTarget, options)

        expect(settings.characterOrder).toEqual(['char-a', 'char-b'])
        expect(settings.pluginStorageMeta).toEqual({ small: { plugin: 'small-memory', updatedAt: 2 } })
        expect(index).toEqual([{ chaId: 'char-a' }, { chaId: 'char-b' }])
        expect(character.chatFolders.map((folder: any) => folder.id)).toEqual(['folder-open'])
        expect(character.chats.map((chat: any) => chat.id)).toEqual(['chat-open'])
        expect(hiddenCharacter).toBeUndefined()
        expect(pluginStorage).toEqual({ small: { entries: ['small synthetic value'] } })

        const nextSettings = {
            ...settings,
            language: 'ko',
            characterOrder: ['char-b', 'char-a'],
        }
        const nextIndex = [index[1], index[0]]
        const nextPluginStorage = {
            ...pluginStorage,
            small: { entries: ['edited synthetic value'] },
        }
        service.apply({ operations: [
            operation(settingsTarget, settings, nextSettings),
            operation(indexTarget, index, nextIndex),
            operation(pluginTarget, pluginStorage, nextPluginStorage),
            operation(visibleCharacterTarget, character, { ...character, name: 'Visible edit' }),
        ] }, options)

        expect(store.getEntity(settingsTarget).characterOrder).toEqual([
            'char-b',
            { id: 'private-folder', name: 'Private', localOnly: true, data: ['char-hidden'] },
            'char-a',
        ])
        expect(store.getEntity(indexTarget).map((entry: any) => entry.chaId))
            .toEqual(['char-b', 'char-hidden', 'char-a'])
        expect(store.getEntity(visibleCharacterTarget).chats.map((chat: any) => chat.id))
            .toEqual(['chat-private', 'chat-open'])
        expect(store.getChatState('char-a', 'chat-private')?.chat.message)
            .toEqual([{ chatId: 'message-private', data: 'private synthetic body' }])
        expect(store.getEntity(pluginTarget)).toEqual({
            large: { entries: ['large synthetic value'] },
            small: { entries: ['edited synthetic value'] },
            legacy: { entries: ['unclassified synthetic value'] },
        })
        expect(store.getEntity(settingsTarget).pluginStorageMeta).toEqual({
            large: { plugin: 'large-memory', updatedAt: 1 },
            small: { plugin: 'small-memory', updatedAt: 2 },
            legacy: { plugin: 'removed-plugin', updatedAt: 3 },
        })
    })

    it('creates a character and its first chat metadata atomically', () => {
        const { store, service } = createHarness()
        const indexTarget = { kind: 'character-index' }
        const index = readValue(service, indexTarget)
        const target = { kind: 'character', id: 'new-character' }
        const character = { chaId: target.id, name: 'New', chats: [{ id: 'new-chat', name: 'First', _stub: true }] }
        service.apply({ operations: [
            operation(indexTarget, index, [...index, { chaId: target.id }]),
            operation(target, undefined, character),
        ] })
        expect(readValue(service, target)).toEqual(character)
        expect(store.getChatState(target.id, 'new-chat')?.chat).toMatchObject({ id: 'new-chat', message: [] })
    })

    it('initializes chat bodies atomically and rolls back invalid bodies with their parent metadata', () => {
        const { store, service } = createHarness(false)
        const initial = databaseToInitialEntities({ language: 'en', characters: [{
            chaId: 'new', chats: [{ id: 'first', name: 'First', message: [{ chatId: 'm', data: 'initial body' }] }],
        }] })
        const invalid = structuredClone(initial)
        invalid.chats[0].chat.message.push({ chatId: 'm', data: 'duplicate ID' })
        expect(captureError(() => service.initialize(invalid.entries, 0, invalid.chats))).toMatchObject({ status: 400 })
        expect(store.getState()).toMatchObject({ initialized: false, revision: 0 })
        expect(store.getEntity({ kind: 'character', id: 'new' })).toBeUndefined()
        service.initialize(initial.entries, 0, initial.chats)
        expect(store.getChatState('new', 'first')?.chat.message).toEqual([{ chatId: 'm', data: 'initial body' }])
    })

    it.each(['omits', 'overwrites'])('preserves generation metadata when the client %s it', mode => {
        const { store, service } = createHarness()
        const settingsTarget = { kind: 'settings' }
        const characterTarget = { kind: 'character', id: 'char-a' }
        store.commitEntities([
            { target: settingsTarget, value: { ...store.getEntity(settingsTarget), statics: { messages: 7, imports: 1 } } },
            { target: characterTarget, value: { ...store.getEntity(characterTarget), lastInteraction: 123 } },
        ])
        const settings = readValue(service, settingsTarget)
        const character = readValue(service, characterTarget)
        const nextSettings = { ...settings, statics: { imports: 2, messages: 999 } }
        const nextCharacter = { ...character, name: 'Client name', lastInteraction: 999 }
        if (mode === 'omits') {
            delete nextSettings.statics.messages
            delete nextCharacter.lastInteraction
        }
        service.apply({ operations: [
            operation(settingsTarget, settings, nextSettings),
            operation(characterTarget, character, nextCharacter),
        ] })
        expect(store.getEntity(settingsTarget).statics).toEqual({ messages: 7, imports: 2 })
        expect(store.getEntity(characterTarget)).toMatchObject({ name: 'Client name', lastInteraction: 123 })
    })

    it.each([
        { excludeAllPluginStorage: true },
        { excludeUnclassifiedPluginStorage: true },
        { excludedPluginNames: ['large-memory'] },
    ])('keeps excluded plugin values when visible storage is cleared: %j', options => {
        const { store, service } = createHarness()
        const target = { kind: 'plugin-storage' }
        const full = store.getEntity(target)
        const visible = readValue(service, target, options)
        const expected = Object.fromEntries(Object.entries(full).filter(([key]) => !Object.hasOwn(visible, key)))
        service.apply({ operations: [operation(target, visible, {})] }, options)
        expect(store.getEntity(target)).toEqual(expected)
    })

    it('allows only one first client to initialize at revision zero', () => {
        const { store, service: firstClient } = createHarness(false)
        const secondClient = createEntityService({ appDataStore: store })
        const firstSnapshot = firstClient.read([{ kind: 'settings' }])
        const secondSnapshot = secondClient.read([{ kind: 'settings' }])
        expect(firstSnapshot).toMatchObject({ revision: 0, initialized: false })
        expect(secondSnapshot).toMatchObject({ revision: 0, initialized: false })

        const initialize = (language: string) => [
            { target: { kind: 'settings' }, value: { language } },
            { target: { kind: 'character-index' }, value: [] },
        ]
        expect(firstClient.initialize(initialize('en'), 0)).toMatchObject({ success: true, changed: true })
        expect(captureError(() => secondClient.initialize(initialize('ko'), 0)))
            .toMatchObject({ status: 409 })
        expect(store.getEntity({ kind: 'settings' })).toEqual({ language: 'en' })
        expect(store.getState()).toMatchObject({ initialized: true, revision: 1 })
    })
})
