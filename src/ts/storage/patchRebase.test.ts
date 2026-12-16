import { describe, expect, it } from 'vitest'
import { reconcilePendingChanges } from './patchRebase'
import { applyDelta, createDelta, DeltaConflictError } from '../../../shared/guardedDelta.mjs'

describe('patch conflict rebase', () => {
    it('keeps local intent visible without silently rebasing an overlapping field onto a new pre-image', () => {
        const base = { prompt: 'A', remoteOnly: 0 }
        const local = { ...base, prompt: 'B' }
        const server = { prompt: 'C', remoteOnly: 1 }
        const reconciled = reconcilePendingChanges(base, local, server)
        expect(reconciled.mergedValue).toEqual({ prompt: 'B', remoteOnly: 1 })
        expect(() => applyDelta(server, createDelta(reconciled.baseline, reconciled.mergedValue))).toThrow(
            DeltaConflictError,
        )
    })

    it('keeps message conflicts atomic while replaying an independent edit over a new image', () => {
        const base = { message: [{ chatId: 'old', role: 'user', data: 'before' }] }
        const local = { message: [{ ...base.message[0], data: 'local' }] }
        const server = {
            message: [
                { ...base.message[0], role: 'char' },
                { chatId: 'image', data: 'image' },
            ],
        }
        const reconciled = reconcilePendingChanges(base, local, server, true)
        expect(reconciled.mergedValue.message.map(message => message.chatId)).toEqual(['old', 'image'])
        expect(() => applyDelta(server, createDelta(reconciled.baseline, reconciled.mergedValue))).toThrow(
            DeltaConflictError,
        )
    })
    it.each([
        { field: 'chats', key: 'id' },
        { field: 'characters', key: 'chaId' },
        { field: 'message', key: 'chatId' },
    ])('does not duplicate an acknowledged addition in $field', ({ field, key }) => {
        const old = { [key]: 'old', name: 'Old' }
        const added = { [key]: 'new', name: 'New' }
        const base = { [field]: [old] }
        const local = { [field]: [added, old] }
        // Content-first creation appends on the server, while the UI prepends.
        const server = { [field]: [old, added] }
        const { mergedValue } = reconcilePendingChanges(base, local, server)

        expect(mergedValue).toEqual(local)
        expect(server[field]).toEqual([old, added])
        expect(reconcilePendingChanges(base, local, mergedValue).mergedValue).toEqual(local)
    })

    it('matches nested edits and deletions by identity after server reordering', () => {
        const base = {
            characters: [
                {
                    chaId: 'a',
                    chats: [
                        { id: 'one', name: 'One', folderId: null },
                        { id: 'two', name: 'Two', folderId: null },
                    ],
                },
            ],
        }
        const local = structuredClone(base)
        local.characters[0].chats[1].name = 'Renamed locally'
        local.characters[0].chats.shift()
        const server = {
            characters: [
                { chaId: 'concurrent', chats: [] },
                {
                    chaId: 'a',
                    chats: [
                        { id: 'two', name: 'Two', folderId: 'server-folder' },
                        { id: 'three', name: 'Server addition', folderId: null },
                        base.characters[0].chats[0],
                    ],
                },
            ],
        }

        const { mergedValue } = reconcilePendingChanges(base, local, server)
        expect(mergedValue.characters).toEqual([
            { chaId: 'concurrent', chats: [] },
            {
                chaId: 'a',
                chats: [
                    { id: 'two', name: 'Renamed locally', folderId: 'server-folder' },
                    { id: 'three', name: 'Server addition', folderId: null },
                ],
            },
        ])
    })

    it('preserves unrelated server settings and server deletions', () => {
        const base = {
            language: 'ko',
            settings: { local: 1, remote: 1, removed: 'old' },
            modules: [
                { id: 'deleted', name: 'Deleted on server' },
                { id: 'kept', name: 'Kept' },
            ],
        }
        const local = structuredClone(base)
        local.settings.local = 2
        local.modules[1].name = 'Local edit'
        const server = { language: 'en', settings: { local: 1, remote: 2 }, modules: [base.modules[1]] }
        expect(reconcilePendingChanges(base, local, server).mergedValue).toEqual({
            language: 'en',
            settings: { local: 2, remote: 2 },
            modules: [{ id: 'kept', name: 'Local edit' }],
        })
    })

    it("preserves another client's list order when only editing an item field", () => {
        const base = {
            modules: [
                { id: 'a', name: 'A' },
                { id: 'b', name: 'B' },
            ],
        }
        const local = { modules: [{ id: 'a', name: 'Edited' }, base.modules[1]] }
        const server = { modules: [base.modules[1], { id: 'c', name: 'Concurrent' }, base.modules[0]] }
        expect(reconcilePendingChanges(base, local, server).mergedValue).toEqual({
            modules: [base.modules[1], { id: 'c', name: 'Concurrent' }, local.modules[0]],
        })
    })
})
