import type { Database } from './database.svelte'
import {
    collectionFields,
    databaseToEntities,
    entitiesToDatabase,
    diffEntities,
    entityKey,
} from '../../../shared/entities.mjs'
import { chatToStub } from '../../../shared/chatShape.mjs'
import {
    characterToPersistentShape,
    characterWithServerBaseline,
    rootValueWithServerBaseline,
} from './persistenceShape'
import { normalizeJSON } from './normalizeJSON'

type BaselineCharacter = { chaId: string; name?: string; chats?: object[] }
type BaselineData = object & { characters?: BaselineCharacter[]; pluginCustomStorage?: unknown }

export type SaveChanges = {
    character: string[]
    chat: [string, string][]
    root: boolean
    botPreset: boolean
    modules: boolean
    plugins: boolean
    pluginCustomStorage: boolean
}

const collectionChangeKeys: Record<string, 'botPreset' | 'modules' | 'plugins'> = {
    botPresets: 'botPreset',
    modules: 'modules',
    plugins: 'plugins',
}

export class EntityBaseline {
    private entries = new Map<string, ReturnType<typeof databaseToEntities>[number]>()
    private json = new Map<string, string>()

    private persistentEntry(
        target: ReturnType<typeof databaseToEntities>[number]['target'],
        value: unknown,
        preserveOwned: boolean,
    ) {
        const key = entityKey(target)
        const baseline = this.entries.get(key)?.value
        if (target.kind === 'character') {
            const character = value as BaselineCharacter
            value = {
                ...(preserveOwned
                    ? characterWithServerBaseline(character, baseline)
                    : characterToPersistentShape(character)),
                chats: (character.chats ?? []).map(chat => chatToStub({ ...chat, _stub: false })),
            }
        } else if (target.kind === 'settings' && preserveOwned) {
            value = Object.fromEntries(
                Object.entries(value).map(([field, current]) => [
                    field,
                    rootValueWithServerBaseline(field, current, baseline?.[field]),
                ]),
            )
        }
        let serialized: string | undefined
        try {
            serialized = JSON.stringify(value)
        } catch {}
        const normalized =
            serialized !== undefined && this.json.get(key) === serialized ? baseline : normalizeJSON(value)
        return { target, value: normalized }
    }

    private persistentEntries(data: BaselineData, preserveOwned: boolean) {
        return databaseToEntities(data).map(({ target, value }) => this.persistentEntry(target, value, preserveOwned))
    }

    private install(entries: ReturnType<typeof databaseToEntities>) {
        this.entries = new Map(entries.map(entry => [entityKey(entry.target), entry]))
        this.json = new Map(entries.map(entry => [entityKey(entry.target), JSON.stringify(entry.value)]))
    }

    async init(data: object) {
        this.install(this.persistentEntries(data, false))
    }

    getBaselineSnapshot(): Database & Record<string, unknown> {
        return structuredClone(entitiesToDatabase([...this.entries.values()])) as Database & Record<string, unknown>
    }

    private setScoped(data: BaselineData, changes: SaveChanges) {
        data ??= {}
        const previous: ReturnType<typeof databaseToEntities> = []
        const next: ReturnType<typeof databaseToEntities> = []
        const updates = new Map<string, ReturnType<typeof databaseToEntities>[number] | undefined>()
        const update = (
            target: ReturnType<typeof databaseToEntities>[number]['target'],
            value: unknown,
            exists = true,
        ) => {
            const key = entityKey(target)
            const before = this.entries.get(key)
            if (before) previous.push(before)
            if (!exists) {
                updates.set(key, undefined)
                return
            }
            const entry = this.persistentEntry(target, value, true)
            updates.set(key, entry)
            next.push(entry)
        }
        const updateCollection = (field: string) => {
            const target = { kind: 'collection', field }
            update(target, data[field], Object.hasOwn(data, field))
        }

        if (changes.root) {
            const settings: Record<string, unknown> = {}
            for (const field of Object.keys(data)) {
                if (field === 'characters' || field === 'pluginCustomStorage' || Object.hasOwn(collectionFields, field))
                    continue
                Object.defineProperty(settings, field, {
                    value: data[field],
                    enumerable: true,
                    configurable: true,
                    writable: true,
                })
            }
            update({ kind: 'settings' }, settings)
        }
        for (const field of Object.keys(collectionFields)) {
            if (changes[collectionChangeKeys[field] ?? 'root']) updateCollection(field)
        }
        if (changes.pluginCustomStorage) {
            update({ kind: 'plugin-storage' }, data.pluginCustomStorage, data.pluginCustomStorage !== undefined)
        }
        if (changes.character.length > 0) {
            const characters = data.characters ?? []
            const characterById = new Map<string, BaselineCharacter>(
                characters.map(character => [character.chaId, character]),
            )
            const currentIds = characters.map(character => character.chaId)
            const previousIndex: Pick<BaselineCharacter, 'chaId'>[] = this.entries.get('character-index')?.value ?? []
            update(
                { kind: 'character-index' },
                currentIds.map(chaId => ({ chaId })),
            )

            const changedIds = new Set(changes.character)
            const currentIdSet = new Set(currentIds)
            const previousIds = new Set<string>(previousIndex.map(entry => entry.chaId))
            for (const chaId of previousIds) if (!currentIdSet.has(chaId)) changedIds.add(chaId)
            for (const chaId of currentIds) {
                if (!previousIds.has(chaId)) changedIds.add(chaId)
            }
            for (const chaId of changedIds) {
                const target = { kind: 'character', id: chaId }
                const character = characterById.get(chaId)
                update(target, character, character !== undefined)
            }
        }

        const operations = diffEntities(previous, next)
        for (const [key, entry] of updates) {
            if (entry) {
                this.entries.set(key, entry)
                this.json.set(key, JSON.stringify(entry.value))
            } else {
                this.entries.delete(key)
                this.json.delete(key)
            }
        }
        return { operations }
    }

    async set(data: object, changes?: SaveChanges) {
        if (changes) return this.setScoped(data, changes)
        const next = this.persistentEntries(data, true)
        const operations = diffEntities([...this.entries.values()], next)
        this.install(next)
        return { operations }
    }
}
