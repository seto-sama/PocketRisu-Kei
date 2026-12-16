// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCanonicalChatService } from './chatStore.js'
import { createAppDataStore } from './appDataStore.js'
import { createBookmarkStore } from './bookmarkStore.js'
import { openDatabase } from './sqlite.js'
import type { DatabaseSync } from 'node:sqlite'
import { createDelta } from '../shared/guardedDelta.mjs'

const openDatabases: DatabaseSync[] = []
afterEach(() => {
    while (openDatabases.length > 0) openDatabases.pop()?.close()
})

const room = (fields: Record<string, any> = {}) => ({ id: 'room-1', name: 'Room', message: [] as any[], ...fields })

function createServiceHarness(initialChat: any, overrides: Record<string, any> = {}) {
    const sqlite = openDatabase(':memory:')
    openDatabases.push(sqlite)
    const store = createAppDataStore(sqlite)
    store.replaceFromProjection({ characters: [{ chaId: 'character-1', chats: [initialChat] }] })
    const commit = async ({ characterId, chatId, chat, expectedEtag, changes }: any) => changes === undefined
        ? store.commitChat(characterId, chatId, chat, expectedEtag)
        : store.commitChatDelta(characterId, chatId, changes, expectedEtag)
    const service = createCanonicalChatService({
        queueStorageOperation: (operation: () => Promise<any>) => operation(),
        loadChat: async (characterId: string, chatId: string) => store.getChatState(characterId, chatId),
        getGenerationWorkflowInputChat: () => undefined,
        persistChat: commit,
        publishChatCommitted: () => {},
        ...overrides,
    })
    const stored = () => store.getChatState('character-1', initialChat.id)
    return {
        store,
        bookmarks: createBookmarkStore(sqlite),
        stored: () => stored()?.chat,
        replaceStored: (chat: any) => store.commitChat('character-1', chat.id, chat, stored()?.etag),
        service,
    }
}

describe('canonical chat service', () => {
    it('ingests carried bookmarks and prunes server-deleted messages through the shared commit boundary', async () => {
        const initial = room({ message: [{ chatId: 'one', data: 'Synthetic body' }] })
        const publishChatCommitted = vi.fn()
        const harness = createServiceHarness(initial, { publishChatCommitted })
        await harness.service.commitServerMutation({
            characterId: 'character-1', chatId: initial.id,
            mutate: (chat: any) => ({ ...chat, bookmarks: ['one', 'missing'], bookmarkTagIds: { one: ['tag'] } }),
        })
        expect(harness.stored()).toEqual(initial)
        expect(harness.bookmarks.catalog().entries).toMatchObject([
            { messageId: 'one', preview: 'Synthetic body', tagIds: ['tag'] },
        ])
        await harness.service.commitServerMutation({
            characterId: 'character-1', chatId: initial.id,
            mutate: (chat: any) => ({ ...chat, message: [] }),
        })
        expect(harness.bookmarks.catalog().entries).toEqual([])
        expect(publishChatCommitted.mock.calls.map(([event]) => event.bookmarksChanged)).toEqual([true, true])
    })

    it('rejects duplicate message IDs from server mutations as bad requests', async () => {
        const initial = room({ message: [{ chatId: 'message-1', role: 'user', data: 'hello' }] })
        const duplicate = { ...initial, message: [...initial.message, { ...initial.message[0], data: 'duplicate' }] }
        const harness = createServiceHarness(initial)

        await expect(harness.service.commitServerMutation({
            characterId: 'character-1', chatId: initial.id, mutate: () => duplicate,
        })).rejects.toMatchObject({ httpStatus: 400 })
        expect(harness.stored()).toEqual(initial)
    })

    it.each(['user', 'server'])('keeps runtime and legacy bookmark fields out of %s commits', async kind => {
        const base = room({ message: [{ chatId: 'message', role: 'user', data: 'text' }] })
        const edited = { ...base, note: 'edited', isStreaming: true, _stub: true, _placeholder: true, bookmarks: ['message'], bookmarkNames: { message: 'name' }, bookmarkTagIds: { message: ['tag'] } }
        const harness = createServiceHarness(base)
        const input = { characterId: 'character-1', chatId: 'room-1', changes: createDelta(base, edited) }
        await (kind === 'user'
            ? harness.service.commitDelta(input)
            : harness.service.commitServerMutation({
                characterId: input.characterId, chatId: input.chatId, mutate: () => edited,
            }))
        expect(harness.stored()).toEqual({ ...base, note: 'edited' })
    })

    it('applies a deletion over a concurrently committed image without a historical version', async () => {
        const base = room({ message: [{ chatId: 'old', role: 'user', data: 'old' }] })
        const current = { ...base, message: [...base.message, { chatId: 'image', role: 'char', data: 'image' }] }
        const harness = createServiceHarness(current)
        await harness.service.commitDelta({
            characterId: 'character-1', chatId: 'room-1',
            changes: createDelta(base, { ...base, message: [] }),
        })
        expect(harness.stored().message).toEqual([current.message[1]])
    })

    it('rejects edits to the same message and keeps the failed batch out of persistence', async () => {
        const base = room({ note: 'before', message: [
            { chatId: 'same', role: 'user', data: 'old' },
            { chatId: 'independent', role: 'char', data: 'old' },
        ] })
        const current = { ...base, message: [{ ...base.message[0], data: 'remote' }, base.message[1]] }
        const harness = createServiceHarness(current)
        const independent = { ...base.message[1], data: 'local' }
        await harness.service.commitDelta({
            characterId: 'character-1', chatId: 'room-1',
            changes: createDelta(base, { ...base, message: [base.message[0], independent] }),
        })
        current.message[1] = independent
        expect(harness.stored()).toEqual(current)
        await expect(harness.service.commitDelta({
            characterId: 'character-1', chatId: 'room-1',
            changes: createDelta(base, { ...base, note: 'local', message: [{ ...base.message[0], data: 'local' }, base.message[1]] }),
        })).rejects.toMatchObject({ httpStatus: 409, code: 'CHAT_CONTENT_CHANGED' })
        expect(harness.stored()).toEqual(current)
    })

    it('checks the input revision at both snapshot creation and persistence', async () => {
        const base = room({ folderId: 'previous', message: [{ chatId: 'old', data: 'old' }] })
        const harness = createServiceHarness(base)
        const { etag } = harness.store.getChatState('character-1', base.id)!
        const message = { chatId: 'new', data: 'new' }
        const changes = createDelta(base, { ...base, message: [...base.message, message] })
        const metadata = { id: base.id, name: 'Local' }
        const restore = () => harness.service.restoreGenerationInput('character-1', base.id, {
            changes, baseEtag: etag, metadata,
        })
        expect(await restore()).toEqual({ ...metadata, message: [...base.message, message] })
        const concurrent = { ...base, note: 'other device' }
        harness.replaceStored(concurrent)
        await expect(restore()).rejects.toMatchObject({ code: 'CHAT_CONTENT_CHANGED' })
        await expect(harness.service.commitDelta({
            characterId: 'character-1', chatId: base.id, changes, expectedEtag: etag, generationInput: true,
        })).rejects.toMatchObject({ code: 'CHAT_CONTENT_CHANGED' })
        expect(harness.stored()).toEqual(concurrent)
    })

    it('commits a server-owned image projection to canonical storage', async () => {
        const harness = createServiceHarness(room({ message: [{ chatId: 'image-1', data: 'old' }] }))

        const result = await harness.service.commitServerMutation({
            characterId: 'character-1',
            chatId: 'room-1',
            reason: 'image-generation-result',
            mutate: (chat: any) => {
                chat.message[0].data = '{{inlayed::generated-1}}'
            },
        })

        expect(result.chat.message[0].data).toBe('{{inlayed::generated-1}}')
        expect(harness.stored()).toEqual(result.chat)
    })

    it('keeps list metadata from the durable store over a stale submitted body', async () => {
        const initial = room({ name: 'canonical name', folderId: null })
        const submitted = room({
            name: 'stale name', folderId: 'stale-folder',
            message: [{ chatId: 'saved-1', role: 'user', data: 'saved' }],
        })
        const harness = createServiceHarness(initial)

        await harness.service.commitDelta({
            characterId: 'character-1',
            chatId: 'room-1',
            changes: createDelta(initial, submitted),
            originClientId: 'client-a',
        })

        expect(harness.stored()).toEqual({ ...submitted, name: 'canonical name', folderId: null })
    })

    it('treats an identical user-edit retry after a lost response as idempotent', async () => {
        const before = room()
        const alreadyCommitted = room({ message: [{ chatId: 'saved-1', role: 'user', data: 'saved' }] })
        const harness = createServiceHarness(alreadyCommitted)

        const result = await harness.service.commitDelta({
            characterId: 'character-1',
            chatId: 'room-1',
            changes: createDelta(before, alreadyCommitted),
        })

        expect(result.changed).toBe(false)
        expect(harness.stored()).toEqual(alreadyCommitted)
    })

    it.each([false, true])('uses the committed hook effects as the output merge base (autosaved=%s)', async autosaved => {
        const input = room({ scriptstate: { $state: '{"turn":1,"days":2}', $display: 'full' } })
        const prepared = {
            ...input,
            scriptstate: { ...input.scriptstate, $state: '{"days":2,"turn":1}' },
        }
        const generated = {
            ...prepared,
            scriptstate: { ...prepared.scriptstate, $state: '{"turn":2,"days":3}' },
            message: [{ role: 'char', data: 'answer', chatId: 'generated-1' }],
        }
        const base = autosaved ? prepared : input
        const harness = createServiceHarness(base, { getGenerationWorkflowInputChat: () => prepared })
        const target = { characterId: 'character-1', chatId: input.id }
        await harness.service.commitDelta({
            ...target, changes: createDelta(base, prepared), generationInput: true,
            expectedEtag: harness.store.getChatState(target.characterId, input.id)!.etag,
        })
        const current = { ...prepared, scriptstate: { ...prepared.scriptstate, $display: 'compact' } }
        await harness.service.commitDelta({ ...target, changes: createDelta(prepared, current) })

        const result = await harness.service.commitGenerationResult({
            job: { characterId: 'character-1', roomId: input.id },
            workflow: {
                workflowId: 'workflow-1',
                context: { postprocess: { chatPatch: [], character: {}, messageChatId: 'generated-1' } },
            },
            chat: generated,
        })

        expect(result.chat.scriptstate).toEqual({ ...generated.scriptstate, $display: 'compact' })
        expect(harness.stored()).toEqual(result.chat)
        expect(result.chat.message).toEqual(generated.message)
    })

    it('keeps a conflicting generation uncommitted until the exact compared values are resolved', async () => {
        const input = room({ scriptstate: { $score: '10', $mood: 'neutral' } })
        const current = { ...input, scriptstate: { $score: '20', $mood: 'angry', $display: 'light' } }
        const generated = { ...input, scriptstate: { $score: '13', $mood: 'happy' }, message: [
            { role: 'char', data: 'answer', chatId: 'generated-1' },
        ] }
        const harness = createServiceHarness(current, { getGenerationWorkflowInputChat: () => input })
        const workflow: any = {
            workflowId: 'workflow-1',
            context: { postprocess: { chatPatch: [], character: {}, messageChatId: 'generated-1' } },
            steps: [{ key: 'message.materialize', metadata: {} }],
        }
        const commit = () => harness.service.commitGenerationResult({
            job: { characterId: 'character-1', roomId: 'room-1' }, workflow, chat: generated,
        })
        const conflict = await commit().catch((error: any) => error)
        expect(conflict).toMatchObject({ httpStatus: 409, conflicts: ['/scriptstate/$score', '/scriptstate/$mood'], action: { kind: 'ui.resolve-conflict' } })
        expect(harness.stored()).toEqual(current)

        workflow.steps[0].metadata.responses = { [conflict.action.actionId]: ['local', 'server'] }
        harness.replaceStored({ ...current, scriptstate: { ...current.scriptstate, $score: '30' } })
        const changed = await commit().catch((error: any) => error)
        expect(changed).toMatchObject({ httpStatus: 409, action: { kind: 'ui.resolve-conflict' } })
        expect(harness.stored().scriptstate.$score).toBe('30')

        workflow.steps[0].metadata.responses[changed.action.actionId] = ['local', 'server']
        const resolved = await commit()
        expect(resolved.chat).toMatchObject({ scriptstate: { $score: '13', $mood: 'angry', $display: 'light' }, message: generated.message })
        expect(harness.stored()).toEqual(resolved.chat)
    })
})
