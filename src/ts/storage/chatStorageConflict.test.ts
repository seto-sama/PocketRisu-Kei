// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chat } from './database.svelte'
import { collectChatValues, exportChatRows, overwriteModelBindings } from './chatProjections'
import { emptyModelBinding } from '../preset/types'
import { ConflictError } from './storageRequest'
import { saveConflictState, SaveConflictCancelledError } from './saveConflict.svelte'
import { applyDelta, valuesEqual, DeltaConflictError } from '../../../shared/guardedDelta.mjs'
import {
    ensureChatHydrated,
    discardPendingChatSaves,
    fetchChatFromServer,
    getFetchedChatState,
    prepareGenerationCommit,
    saveChatToServer,
} from './chatStorage'
import {
    discardAllChatWorkingCopies,
    discardAllChatGenerationProjections,
    isChatWorkingCopyDirty,
    forgetDeletedChatState,
    markChatWorkingCopyDirty,
} from './chatWorkingCopy'

const backend = vi.hoisted(() => ({
    chat: undefined as Chat | undefined,
    version: 0,
    beforeSave: undefined as (() => Promise<void>) | undefined,
    beforeFetch: undefined as (() => Promise<void>) | undefined,
    realStorage: {
        exportChats: vi.fn(),
        fetchChatState: vi.fn(),
        fetchChatProjections: vi.fn(),
        patchChatContent: vi.fn(),
        getChatEtag: vi.fn(),
    },
}))
vi.mock('./autoStorage', () => ({ forageStorage: { Init: vi.fn(), realStorage: backend.realStorage } }))
vi.mock('./database.svelte', () => ({ isChatStub: () => false }))

function deferred() {
    let resolve!: () => void
    let start!: () => void
    const promise = new Promise<void>(done => {
        resolve = done
    })
    const started = new Promise<void>(done => {
        start = done
    })
    return {
        promise,
        resolve,
        started,
        wait: () => {
            start()
            return promise
        },
    }
}

const makeChat = () =>
    ({
        id: 'room',
        note: '',
        name: 'Room',
        localLore: [],
        message: [
            { chatId: 'old', role: 'user', data: 'old message' },
            { chatId: 'keep', role: 'char', data: 'keep this' },
        ],
        savedToggleValues: { toggle_prompt: 'A' },
    }) as Chat

beforeEach(() => {
    discardAllChatWorkingCopies()
    discardPendingChatSaves()
    discardAllChatGenerationProjections()
    backend.chat = makeChat()
    backend.version = 0
    backend.beforeSave = undefined
    backend.beforeFetch = undefined
    backend.realStorage.fetchChatProjections.mockReset()
    backend.realStorage.getChatEtag.mockReset().mockImplementation(() => `etag-${backend.version}`)
    backend.realStorage.fetchChatState.mockReset().mockImplementation(async () => {
        await backend.beforeFetch?.()
        return { chat: structuredClone(backend.chat), etag: `etag-${backend.version}` }
    })
    backend.realStorage.patchChatContent.mockReset().mockImplementation(async (_characterId, _chatId, request) => {
        await backend.beforeSave?.()
        try {
            const next = applyDelta(backend.chat, request.changes)
            if (!valuesEqual(next, backend.chat)) backend.version++
            backend.chat = next
            return { etag: `etag-${backend.version}` }
        } catch (error) {
            if (error instanceof DeltaConflictError)
                throw new ConflictError('Chat content changed', `etag-${backend.version}`)
            throw error
        }
    })
})

describe('generation input without a cached baseline', () => {
    beforeEach(() => forgetDeletedChatState('character', 'room'))

    it('sends only the appended message on both cold and warm starts', async () => {
        const history = makeChat()
        history.message = Array.from({ length: 4003 }, (_, i) => ({
            chatId: String(i),
            role: 'user',
            data: 'synthetic history '.repeat(40),
        }))
        backend.chat = history
        const local = structuredClone(history)
        local.message.push({ chatId: 'new', role: 'user', data: 'synthetic' })
        markChatWorkingCopyDirty('character', local.id)
        const commit = await prepareGenerationCommit('character', local)
        expect(commit?.expectedEtag).toBe('etag-0')
        expect(applyDelta(backend.chat, commit!.changes)).toEqual(local)
        expect(JSON.stringify(commit!.changes)).not.toContain('synthetic history')
        const warm = await prepareGenerationCommit('character', local)
        expect(warm?.changes).toEqual(commit!.changes)
        expect(backend.realStorage.fetchChatState).toHaveBeenCalledTimes(1)
    })

    it('stops if the server history differs or the room is missing', async () => {
        const local = makeChat()
        local.message[0].data = 'different'
        expect(await prepareGenerationCommit('character', local)).toBeNull()
        backend.realStorage.fetchChatState.mockResolvedValueOnce(null)
        expect(await prepareGenerationCommit('character', local)).toBeNull()
    })
})

describe('guarded chat saves', () => {
    it('saves the final toggle value when edits arrive during an earlier save', async () => {
        const live = await fetchChatFromServer('character', 'room')
        for (const value of ['B', 'C']) {
            live.savedToggleValues.toggle_prompt = value
            markChatWorkingCopyDirty('character', 'room', 'etag-0')
        }
        const gate = deferred()
        backend.beforeSave = gate.wait
        const first = saveChatToServer('character', 'room', live)
        await gate.started
        live.savedToggleValues.toggle_prompt = 'B'
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        const last = saveChatToServer('character', 'room', live)
        gate.resolve()
        await Promise.all([first, last])

        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('B')
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(false)
    })

    it('keeps a deletion alongside an image committed immediately before the patch', async () => {
        const live = await fetchChatFromServer('character', 'room')
        live.message.shift()
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        backend.beforeSave = async () => {
            backend.chat.message.push({ chatId: 'image', role: 'char', kind: 'imageGeneration', data: 'new image' })
            backend.version++
            backend.beforeSave = undefined
        }
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.message.map(message => message.chatId)).toEqual(['keep', 'image'])
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(false)

        live.note = 'another edit'
        markChatWorkingCopyDirty('character', 'room', `etag-${backend.version}`)
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.note).toBe('another edit')
        expect(backend.chat.message.map(message => message.chatId)).toEqual(['keep', 'image'])
    })

    it('settles a lost acknowledgement before sending the next toggle value', async () => {
        const live = await fetchChatFromServer('character', 'room')
        live.savedToggleValues.toggle_prompt = 'C'
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        const send = backend.realStorage.patchChatContent.getMockImplementation()!
        backend.realStorage.patchChatContent.mockImplementationOnce(async (...args) => {
            await send(...args)
            throw new TypeError('Failed to fetch')
        })
        await expect(saveChatToServer('character', 'room', live)).rejects.toThrow('Failed to fetch')
        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('C')

        live.savedToggleValues.toggle_prompt = 'B'
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('B')
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(false)
    })

    it('does not adopt an older fetch baseline after a save has acknowledged', async () => {
        const live = await fetchChatFromServer('character', 'room')
        const old = { chat: structuredClone(backend.chat), etag: 'etag-0' }
        const gate = deferred()
        backend.realStorage.fetchChatState.mockImplementationOnce(async () => {
            await gate.promise
            return old
        })
        const fetching = fetchChatFromServer('character', 'room')
        live.savedToggleValues.toggle_prompt = 'B'
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        await saveChatToServer('character', 'room', live)
        gate.resolve()
        await fetching

        live.savedToggleValues.toggle_prompt = 'C'
        markChatWorkingCopyDirty('character', 'room', `etag-${backend.version}`)
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('C')
    })

    it('keeps the newer baseline when overlapping read responses arrive out of order', async () => {
        const gate = deferred()
        const old = { chat: structuredClone(backend.chat), etag: 'etag-0' }
        backend.realStorage.fetchChatState.mockImplementationOnce(async () => {
            await gate.wait()
            return old
        })
        const first = fetchChatFromServer('character', 'room')
        await gate.started
        backend.chat.savedToggleValues.toggle_prompt = 'C'
        backend.version++
        const live = await fetchChatFromServer('character', 'room')
        gate.resolve()
        const older = await first
        expect(getFetchedChatState(older).isCurrent()).toBe(false)
        expect(getFetchedChatState(live).isCurrent()).toBe(true)
        live.savedToggleValues.toggle_prompt = 'B'
        markChatWorkingCopyDirty('character', 'room', 'etag-1')
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('B')
    })

    it('saves the final bound toggle value alongside an unrelated server edit', async () => {
        const live = await fetchChatFromServer('character', 'room')
        for (const value of ['B', 'C', 'B']) {
            live.savedToggleValues.toggle_prompt = value
            markChatWorkingCopyDirty('character', 'room', 'etag-0')
        }
        backend.chat.note = 'server update'
        backend.version++
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('B')
        expect(backend.chat.note).toBe('server update')

        live.savedToggleValues.toggle_prompt = 'D'
        markChatWorkingCopyDirty('character', 'room', `etag-${backend.version}`)
        await saveChatToServer('character', 'room', live)
        expect(backend.chat.savedToggleValues.toggle_prompt).toBe('D')
        expect(backend.chat.note).toBe('server update')
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(false)
    })

    it('rechecks the current chat after waiting in the save queue', async () => {
        let live = await fetchChatFromServer('character', 'room')
        live.note = 'user edit'
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        const gate = deferred()
        backend.beforeSave = gate.wait
        const first = saveChatToServer('character', 'room', live)
        await gate.started
        const queued = saveChatToServer('character', 'room', live, {
            tracked: true,
            getChat: () => live,
        })
        live = { ...structuredClone(live), message: [], isStreaming: true }
        gate.resolve()
        await Promise.all([first, queued])

        expect(backend.chat.note).toBe('user edit')
        expect(backend.chat).not.toHaveProperty('isStreaming')
        expect(backend.chat.message).toHaveLength(2)
    })

    it('keeps both versions and the local dirty state when conflict resolution is cancelled', async () => {
        const live = await fetchChatFromServer('character', 'room')
        live.message[0].data = 'local edit'
        markChatWorkingCopyDirty('character', 'room', 'etag-0')
        backend.chat.message[0].data = 'remote edit'
        backend.version++

        const saving = saveChatToServer('character', 'room', live)
        await expect.poll(() => saveConflictState.current).not.toBeNull()
        const dialog = saveConflictState.current!
        expect(dialog.items[0].blocks[0].local.text).toBe('local edit')
        expect(dialog.items[0].blocks[0].server.text).toBe('remote edit')
        const cancelled = expect(saving).rejects.toBeInstanceOf(SaveConflictCancelledError)
        dialog.complete(null)
        await cancelled
        expect(backend.chat.message[0].data).toBe('remote edit')
        expect(live.message[0].data).toBe('local edit')
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(true)
    })

    it('keeps server choices and additions alongside edits during conflict fetch and selection', async () => {
        const live = await fetchChatFromServer('character', 'room')
        live.message[0].data = 'my edit'
        live.note = 'my note'
        markChatWorkingCopyDirty('character', 'room')
        backend.chat.message[0].data = 'server edit'
        backend.chat.message.push({ chatId: 'image', role: 'char', data: 'generated image' })
        const gate = deferred()
        backend.beforeFetch = gate.wait
        const saving = saveChatToServer('character', 'room', live)
        await gate.started
        live.message.push({ chatId: 'late', role: 'user', data: 'additional text' })
        markChatWorkingCopyDirty('character', 'room')
        gate.resolve()
        await expect.poll(() => saveConflictState.current).not.toBeNull()
        live.note = 'updated during selection'
        saveConflictState.current!.complete(['server'])
        await saving
        expect(backend.chat.message[0].data).toBe('server edit')
        expect(backend.chat.message.map(message => message.chatId)).toEqual(['old', 'keep', 'late', 'image'])
        expect(backend.chat.note).toBe('updated during selection')
        expect(live.message).toEqual(backend.chat.message)
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(false)
    })

    it('compares again if the server changes while the dialog is open', async () => {
        const live = await fetchChatFromServer('character', 'room')
        live.message[0].data = 'my edit'
        markChatWorkingCopyDirty('character', 'room')
        backend.chat.message[0].data = 'first server edit'
        const saving = saveChatToServer('character', 'room', live)
        await expect.poll(() => saveConflictState.current).not.toBeNull()
        const first = saveConflictState.current!
        backend.chat.message[0].data = 'second server edit'
        first.complete(['local'])
        await expect.poll(() => saveConflictState.current?.items[0].blocks[0].server.text).toBe('second server edit')
        saveConflictState.current!.complete(['local'])
        await saving
        expect(backend.chat.message[0].data).toBe('my edit')
        expect(isChatWorkingCopyDirty('character', 'room')).toBe(false)
    })
})

describe('projected chat reads', () => {
    const placeholder = (id = 'room') => ({ ...makeChat(), id, message: [], _placeholder: true })
    const owner = (...chats: Chat[]) => ({ chaId: 'character', chats })
    const storage = backend.realStorage

    it('streams unopened chats in place alongside local edits without installing their bodies', async () => {
        const first = { ...placeholder('first'), name: 'Renamed' }
        const live = { ...makeChat(), note: 'unsaved' }
        const last = placeholder('last')
        storage.exportChats.mockImplementationOnce(async function* (targets: { chatId: string }[]) {
            for (const { chatId } of targets) yield { ...makeChat(), id: chatId }
        })
        const rows = []
        for await (const { chat } of exportChatRows([owner(first, live, last)])) rows.push(chat)
        expect(rows.map(chat => chat.id)).toEqual(['first', 'room', 'last'])
        expect(rows[0]).toMatchObject({ name: 'Renamed', message: makeChat().message })
        expect(rows[1].note).toBe('unsaved')
        expect(rows[2].message).toEqual(makeChat().message)
        expect(first.message).toEqual([])
        expect(last.message).toEqual([])
    })

    it('batches unopened chats in order and preserves unsaved local summaries', async () => {
        const chats = Array.from({ length: 1000 }, (_, index) => placeholder(String(index)))
        const live = { ...makeChat(), hypaV3Data: { summaries: [{ text: 'unsaved' }] } } as Chat
        storage.fetchChatProjections.mockImplementation(async (_, targets: { chatId: string }[]) =>
            targets.map(target => [target.chatId]),
        )
        const texts = await collectChatValues([owner(chats[0], live, ...chats.slice(1))], 'hypaSummaries')
        expect(texts).toEqual(['0', 'unsaved', ...chats.slice(1).map(chat => chat.id)])
        const batches = storage.fetchChatProjections.mock.calls
        expect(batches.length).toBeGreaterThan(1)
        expect(batches.length).toBeLessThan(chats.length)
        expect(batches.flatMap(([, targets]) => targets)).toHaveLength(chats.length)
        expect(storage.fetchChatState).not.toHaveBeenCalled()
    })

    it('fails closed if a summary batch is incomplete', async () => {
        storage.fetchChatProjections.mockResolvedValueOnce([])
        await expect(collectChatValues([owner(placeholder())], 'hypaSummaries')).rejects.toThrow()
    })

    it('changes only the selected binding on unloaded and live chats and skips unchanged writes', async () => {
        const binding = { ...emptyModelBinding(), main: 'old', sub: 'keep' }
        const live = { ...makeChat(), id: 'live', modelBinding: binding }
        backend.chat!.modelBinding = binding
        const before = structuredClone(backend.chat)
        const source = { ...emptyModelBinding(), main: 'new' }
        for (let i = 0; i < 2; i++) {
            storage.fetchChatProjections.mockResolvedValueOnce([{ modelBinding: backend.chat!.modelBinding }])
            await overwriteModelBindings([owner(placeholder(), live)], 'main', source, vi.fn())
        }
        expect(storage.fetchChatState).not.toHaveBeenCalled()
        expect(storage.patchChatContent).toHaveBeenCalledOnce()
        expect(backend.chat).toEqual({ ...before, modelBinding: { ...binding, main: 'new' } })
        expect(live.modelBinding).toEqual(backend.chat!.modelBinding)
    })

    it('waits for a pending binding patch before opening the chat', async () => {
        const character = owner(placeholder())
        const gate = deferred()
        backend.beforeSave = gate.wait
        storage.fetchChatProjections.mockResolvedValueOnce([{}])
        const source = { ...emptyModelBinding(), sub: 'auxiliary', separateAux: true }
        const save = overwriteModelBindings([character], 'sub', source, vi.fn())
        await gate.started
        const opening = ensureChatHydrated(character, 0)
        expect(storage.fetchChatState).not.toHaveBeenCalled()
        gate.resolve()
        await save
        expect((await opening)?.modelBinding).toEqual(source)
    })

    it('preserves a concurrent binding change when the user chooses the server', async () => {
        const current = { ...emptyModelBinding(), main: 'remote' }
        backend.chat!.modelBinding = current
        storage.fetchChatProjections
            .mockResolvedValueOnce([{ modelBinding: emptyModelBinding() }])
            .mockResolvedValueOnce([{ modelBinding: current }])
        const pending = overwriteModelBindings([owner(placeholder())], 'main', { ...current, main: 'local' }, vi.fn())
        await expect.poll(() => saveConflictState.current).not.toBeNull()
        saveConflictState.current!.complete(['server'])
        await pending
        expect(backend.chat!.modelBinding).toEqual(current)
        expect(storage.fetchChatState).not.toHaveBeenCalled()
    })
})
