import { describe, expect, it } from 'vitest'
import { EntityBaseline, type SaveChanges } from './entityBaseline'
import { applyEntityDelta, databaseToEntities, entitiesToDatabase, entityKey } from '../../../shared/entities.mjs'

const tracked: SaveChanges = { character: [], chat: [], root: true, botPreset: true, modules: true, plugins: true, pluginCustomStorage: true }

describe('entity save baselines', () => {
    it('round-trips edits and ID ordering while preserving unknown settings and server-owned metadata', async () => {
        const before = {
            futureSetting: { enabled: true }, statics: { messages: 7, imports: 1 },
            modules: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
            plugins: [{ name: 'first', enabled: true }, { name: 'second', enabled: false }],
            characters: [{ chaId: 'c', name: 'Original', lastInteraction: 123,
                chats: [{ id: 't', name: 'Chat', message: [{ chatId: 'm', data: 'synthetic body' }] }] }],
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
        const server = new Map(databaseToEntities(baseline.getBaselineSnapshot()).map(entry => [entityKey(entry.target), entry]))
        const { operations } = await baseline.set(next, tracked)
        for (const { target, changes } of operations) {
            const key = entityKey(target)
            server.set(key, { target, value: applyEntityDelta(server.get(key)?.value, changes) })
        }
        const restored: any = entitiesToDatabase([...server.values()])
        expect(restored).toMatchObject({
            futureSetting: before.futureSetting, statics: { messages: 7, imports: 2 },
            modules: next.modules, plugins: next.plugins,
            characters: [{ chaId: 'c', name: 'Edited', lastInteraction: 123 }],
        })
        expect(restored.characters[0].chats[0]).toEqual({ id: 't', name: 'Chat', _stub: true })
        expect((await baseline.set(next, tracked)).operations).toEqual([])
    })

    it('does not save hydrated chat bodies or transient fields as character metadata', async () => {
        const database = { characters: [{ chaId: 'c', chats: [{ id: 't', name: 'Chat', _stub: true }] }] }
        const baseline = new EntityBaseline()
        await baseline.init(database)
        const hydrated = { characters: [{ chaId: 'c', chatPage: 0, chats: [{
            id: 't', name: 'Chat', message: [{ chatId: 'm', data: 'new body' }], isStreaming: true,
        }] }] }
        expect((await baseline.set(hydrated, tracked)).operations).toEqual([])
        hydrated.characters[0].chats[0].name = 'Renamed'
        await baseline.set(hydrated, tracked)
        expect(baseline.getBaselineSnapshot().characters[0].chats[0]).toEqual({ id: 't', name: 'Renamed', _stub: true })
    })
})
