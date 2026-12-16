import { describe, expect, it } from 'vitest'
import { EntityBaseline } from './entityBaseline'
import { applyEntityDelta, databaseToEntities, entitiesToDatabase, entityKey } from '../../../shared/entities.mjs'

describe('entity save baselines', () => {
    it('round-trips edits and ID ordering while preserving unknown settings and server-owned metadata', async () => {
        const before = {
            futureSetting: { enabled: true },
            statics: { messages: 7, imports: 1 },
            modules: [
                { id: 'a', name: 'A' },
                { id: 'b', name: 'B' },
            ],
            plugins: [
                { name: 'first', enabled: true },
                { name: 'second', enabled: false },
            ],
            characters: [
                {
                    chaId: 'c',
                    name: 'Original',
                    lastInteraction: 123,
                    chats: [{ id: 't', name: 'Chat', message: [{ chatId: 'm', data: 'synthetic body' }] }],
                },
            ],
        }
        const baseline = new EntityBaseline()
        await baseline.init(before)
        const next = structuredClone(before)
        next.modules.reverse()
        next.plugins.reverse()
        next.plugins[0].enabled = true
        next.characters[0].name = 'Edited'
        next.characters[0].lastInteraction = 999
        next.statics.imports = 2
        next.statics.messages = 999
        const server = new Map(
            databaseToEntities(baseline.getBaselineView()).map(entry => [entityKey(entry.target), entry]),
        )
        const { operations } = await baseline.set(next)
        for (const { target, changes } of operations) {
            const key = entityKey(target)
            server.set(key, { target, value: applyEntityDelta(server.get(key)?.value, changes) })
        }
        const restored = entitiesToDatabase([...server.values()]) as typeof before
        expect(restored).toMatchObject({
            futureSetting: before.futureSetting,
            statics: { messages: 7, imports: 2 },
            modules: next.modules,
            plugins: next.plugins,
            characters: [{ chaId: 'c', name: 'Edited', lastInteraction: 123 }],
        })
        expect(restored.characters[0].chats[0]).toEqual({ id: 't', name: 'Chat', _stub: true })
        expect((await baseline.set(next)).operations).toEqual([])
    })

    it('keeps initialized entries detached from caller-owned data', async () => {
        const input = { customSetting: { nested: 'original' } }
        const baseline = new EntityBaseline()
        await baseline.init(input)
        const original = baseline.getBaselineView()
        input.customSetting.nested = 'mutated by caller'
        expect(baseline.getBaselineView().customSetting).toEqual({ nested: 'original' })

        await baseline.set(input)
        expect(original.customSetting).toEqual({ nested: 'original' })
        expect(baseline.getBaselineView().customSetting).toEqual(input.customSetting)
    })

    it('does not advance scoped state when entity diffing rejects an unsafe path', async () => {
        const baseline = new EntityBaseline()
        await baseline.init({ customSetting: { constructor: 'before' } })
        const before = baseline.getBaselineView()

        await expect(
            baseline.set(
                { customSetting: { constructor: 'after' } },
                {
                    character: [],
                    chat: [],
                    root: true,
                    botPreset: false,
                    modules: false,
                    plugins: false,
                    pluginCustomStorage: false,
                },
            ),
        ).rejects.toThrow(/unsafe path key/)

        expect(baseline.getBaselineView()).toEqual(before)
    })

    it('does not save hydrated chat bodies or transient fields as character metadata', async () => {
        const database = { characters: [{ chaId: 'c', chats: [{ id: 't', name: 'Chat', _stub: true }] }] }
        const baseline = new EntityBaseline()
        await baseline.init(database)
        const hydrated = {
            characters: [
                {
                    chaId: 'c',
                    chatPage: 0,
                    chats: [
                        {
                            id: 't',
                            name: 'Chat',
                            message: [{ chatId: 'm', data: 'new body' }],
                            isStreaming: true,
                        },
                    ],
                },
            ],
        }
        expect((await baseline.set(hydrated)).operations).toEqual([])
        hydrated.characters[0].chats[0].name = 'Renamed'
        await baseline.set(hydrated)
        expect(baseline.getBaselineView().characters[0].chats[0]).toEqual({ id: 't', name: 'Renamed', _stub: true })
    })

    it('scopes character saves without reading unrelated character metadata', async () => {
        const baseline = new EntityBaseline()
        await baseline.init({
            characters: [
                { chaId: 'selected', name: 'Before' },
                { chaId: 'untouched', name: 'Safe' },
            ],
        })
        const untouched = { chaId: 'untouched' }
        Object.defineProperty(untouched, 'name', {
            enumerable: true,
            get() {
                throw new Error('unrelated character was read')
            },
        })
        const database = { characters: [{ chaId: 'selected', name: 'After' }, untouched] }

        const { operations } = await baseline.set(database, {
            character: ['selected'],
            chat: [],
            root: false,
            botPreset: false,
            modules: false,
            plugins: false,
            pluginCustomStorage: false,
        })

        expect(operations.map(({ target }) => target)).toEqual([{ kind: 'character', id: 'selected' }])
        expect(baseline.getBaselineView().characters.map(({ name }) => name)).toEqual(['After', 'Safe'])
    })

    it('updates character insertions, removals, and ordering within a scoped save', async () => {
        const baseline = new EntityBaseline()
        await baseline.init({
            characters: [
                { chaId: 'first', name: 'First' },
                { chaId: 'removed', name: 'Removed' },
            ],
        })
        const database = {
            characters: [
                { chaId: 'added', name: 'Added' },
                { chaId: 'first', name: 'First' },
            ],
        }

        const { operations } = await baseline.set(database, {
            character: ['added', 'removed'],
            chat: [],
            root: false,
            botPreset: false,
            modules: false,
            plugins: false,
            pluginCustomStorage: false,
        })

        expect(baseline.getBaselineView().characters.map(({ chaId }) => chaId)).toEqual(['added', 'first'])
        expect(operations.map(({ target }) => target)).toEqual(
            expect.arrayContaining([
                { kind: 'character-index' },
                { kind: 'character', id: 'added' },
                { kind: 'character', id: 'removed' },
            ]),
        )
        expect(operations).toHaveLength(3)
    })

    it('includes root-owned collection fields while leaving dedicated collections untouched', async () => {
        const baseline = new EntityBaseline()
        const rootCollectionFields = [
            'themePresets',
            'togglePresets',
            'imageGenerationPresets',
            'imageStylePresets',
            'imageReferencePresets',
            'translatorPresets',
            'hypaV3Presets',
            'modelPresets',
            'personas',
            'pluginV2',
        ]
        const collection = (field: string, value: string) => [
            {
                [field === 'pluginV2' ? 'name' : 'id']: field,
                value,
            },
        ]
        const before = Object.fromEntries(rootCollectionFields.map(field => [field, collection(field, 'old')]))
        Object.assign(before, {
            botPresets: [{ id: 'bot', value: 'old' }],
            modules: [{ id: 'module', value: 'old' }],
            plugins: [{ name: 'plugin', value: 'old' }],
        })
        await baseline.init(before)
        const next = Object.fromEntries(rootCollectionFields.map(field => [field, collection(field, 'new')]))
        Object.assign(next, {
            botPresets: [{ id: 'bot', value: 'dedicated change' }],
            modules: [{ id: 'module', value: 'dedicated change' }],
            plugins: [{ name: 'plugin', value: 'dedicated change' }],
        })

        await baseline.set(next, {
            character: [],
            chat: [],
            root: true,
            botPreset: false,
            modules: false,
            plugins: false,
            pluginCustomStorage: false,
        })

        const snapshot = baseline.getBaselineView()
        for (const field of rootCollectionFields) expect(snapshot[field]).toEqual(next[field])
        expect(snapshot).toMatchObject({
            botPresets: before.botPresets,
            modules: before.modules,
            plugins: before.plugins,
        })
    })
})
