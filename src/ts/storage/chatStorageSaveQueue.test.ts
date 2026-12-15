import { makeTestChat } from './__testChat'
import type { Chat } from './database.svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyDelta } from '../../../shared/guardedDelta.mjs'
import { flushDirtyChatToServer, saveChatToServer, withChatCommitQueue } from './chatStorage'
import {
    acknowledgeChatCommit,
    createChatCommitSnapshot,
    discardAllChatWorkingCopies,
    markChatWorkingCopyDirty,
} from './chatWorkingCopy'

const storage = vi.hoisted(() => {
    let etag: string | undefined
    let savedChat: Chat
    let version = 0
    let beforeSave: (() => Promise<void>) | undefined
    const persist = (chat: Chat) => {
        savedChat = chat
        etag = `version-${++version}`
        return etag
    }
    return {
        get chat() {
            return savedChat
        },
        commit: (changes: ReturnType<typeof createChatCommitSnapshot>['changes']) =>
            persist(applyDelta(savedChat, changes)),
        pauseNextSave() {
            let start!: () => void
            let release!: () => void
            const started = new Promise<void>(resolve => {
                start = resolve
            })
            const pending = new Promise<void>(resolve => {
                release = resolve
            })
            beforeSave = () => {
                beforeSave = undefined
                start()
                return pending
            }
            return { started, release }
        },
        reset() {
            version = 0
            beforeSave = undefined
            etag = undefined
            savedChat = undefined
        },
        realStorage: {
            patchChatContent: async (
                _characterId: string,
                _chatId: string,
                request: { changes: ReturnType<typeof createChatCommitSnapshot>['changes'] },
            ) => {
                const next = applyDelta(savedChat, request.changes)
                await beforeSave?.()
                return { etag: persist(next) }
            },
            getChatEtag: () => etag,
        },
    }
})

vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: storage.realStorage } }))
vi.mock('./database.svelte', () => ({ isChatStub: () => false }))

beforeEach(() => {
    storage.reset()
    discardAllChatWorkingCopies()
})

describe('chat save serialization', () => {
    it('preserves prepared variables when an earlier autosave finishes', async () => {
        const chat = makeTestChat({
            id: 'prepared-room',
            message: [{ chatId: 'user', role: 'user', data: 'question' }],
            scriptstate: { $state: 'intermediate' },
        })
        const gate = storage.pauseNextSave()
        const autosave = saveChatToServer('character', chat.id, chat)
        await gate.started
        const prepared = { ...structuredClone(chat), scriptstate: { $state: 'prepared' } }
        const generation = withChatCommitQueue('character', chat.id, async () => {
            const input = createChatCommitSnapshot('character', prepared)
            acknowledgeChatCommit(input, storage.commit(input.changes))
        })

        gate.release()
        await Promise.all([autosave, generation])

        expect(storage.chat).toEqual(prepared)
    })

    it('saves an edit made while the chat is being created', async () => {
        const chat = makeTestChat({
            id: 'copy',
            name: 'Copy',
            message: [{ chatId: 'copied-message', role: 'user', data: 'before' }],
        })
        const gate = storage.pauseNextSave()
        const creation = saveChatToServer('character', chat.id, chat)
        await gate.started
        chat.message[0].data = 'after'
        const edit = saveChatToServer('character', chat.id, chat)

        gate.release()
        await Promise.all([creation, edit])

        expect(storage.chat).toEqual(chat)
    })

    it('saves an edited answer before reroll and keeps its empty preview out of storage', async () => {
        const chat = makeTestChat({
            id: 'room',
            message: [{ chatId: 'answer', role: 'char', data: 'edited answer' }],
        })
        const edited = structuredClone(chat)
        markChatWorkingCopyDirty('character', chat.id)
        await flushDirtyChatToServer('character', chat)

        chat.isStreaming = true
        chat.message[0].data = ''
        await flushDirtyChatToServer('character', chat)

        expect(storage.chat).toEqual(edited)
    })
})
