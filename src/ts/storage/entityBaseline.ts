import { databaseToEntities, entitiesToDatabase, diffEntities, entityKey } from '../../../shared/entities.mjs'
import { chatToStub } from '../../../shared/chatShape.mjs'
import { characterToPersistentShape, characterWithServerBaseline, rootValueWithServerBaseline } from './persistenceShape'
import { normalizeJSON } from './normalizeJSON'

export type SaveChanges = {
    character: string[]
    chat: [string, string][]
    root: boolean
    botPreset: boolean
    modules: boolean
    plugins: boolean
    pluginCustomStorage: boolean
}

export class EntityBaseline {
    private entries: ReturnType<typeof databaseToEntities> = []
    private json = new Map<string, string>()

    private persistentEntries(data: any, preserveOwned: boolean) {
        const previous = new Map(this.entries.map(entry => [entityKey(entry.target), entry.value]))
        return databaseToEntities(data).map(({ target, value }) => {
            const baseline: any = previous.get(entityKey(target))
            if (target.kind === 'character') {
                value = {
                    ...(preserveOwned ? characterWithServerBaseline(value, baseline) : characterToPersistentShape(value)),
                    chats: (value.chats ?? []).map((chat: any) => chatToStub({ ...chat, _stub: false })),
                }
            } else if (target.kind === 'settings' && preserveOwned) {
                value = Object.fromEntries(Object.entries(value).map(([field, current]) =>
                    [field, rootValueWithServerBaseline(field, current, baseline?.[field])]))
            }
            let serialized: string | undefined
            try { serialized = JSON.stringify(value) } catch {}
            const key = entityKey(target)
            const normalized = serialized !== undefined && this.json.get(key) === serialized
                ? baseline : normalizeJSON(value)
            return { target, value: normalized }
        })
    }

    private install(entries: ReturnType<typeof databaseToEntities>) {
        this.entries = structuredClone(entries)
        this.json = new Map(this.entries.map(entry => [entityKey(entry.target), JSON.stringify(entry.value)]))
    }

    async init(data: any) { this.install(this.persistentEntries(data, false)) }

    getBaselineSnapshot(): any { return structuredClone(entitiesToDatabase(this.entries)) }

    async set(data: any, _tracked: SaveChanges) {
        const next = this.persistentEntries(data, true)
        const operations = diffEntities(this.entries, next)
        this.install(next)
        return { operations }
    }
}
