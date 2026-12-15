import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
    db: { characters: [] as any[] },
    selected: 0,
    sendChat: vi.fn(),
    alertNormal: vi.fn(),
}))

vi.mock('../storage/database.svelte', () => ({
    getDatabase: () => state.db,
    getCurrentCharacter: () => state.db.characters[state.selected],
    getCurrentChat: () => state.db.characters[state.selected]?.chats[0],
}))
vi.mock('../debug', () => ({ isDebugEnabled: () => false }))
vi.mock('../storage/chatSelection.svelte', () => ({ getChatPage: () => 0 }))
vi.mock('../storage/messageContent', () => ({}))
vi.mock('../stores.svelte', () => ({
    selIdState: {
        get selId() {
            return state.selected
        },
    },
}))
vi.mock('../alert.svelte', () => ({ alertNormal: state.alertNormal }))
vi.mock('../parser/cbsParser', () => ({ risuChatParser: (text: string) => text }))
vi.mock('./tts', () => ({}))
vi.mock('./lorebook.svelte', () => ({}))
vi.mock('./triggers', () => ({}))
vi.mock('./index.svelte', () => ({ chatProcessState: { busy: false, stage: 0 }, sendChat: state.sendChat }))

import { sendChatBatch } from './chatBatch'
import { chatProcessState } from './index.svelte'
import { processMultiCommand } from './command'

async function generateReply(
    _index: number,
    { generationTarget }: { generationTarget: { characterId: string; roomId: string } },
) {
    chatProcessState.busy = true
    const character = state.db.characters.find(item => item.chaId === generationTarget.characterId)
    const index = character.chats.findIndex(item => item.id === generationTarget.roomId)
    const chat = structuredClone(character.chats[index])
    await Promise.resolve()
    chat.message.push({ role: 'char', data: `reply:${chat.message.at(-1).data}` })
    character.chats[index] = chat
    return true
}

beforeEach(() => {
    state.db = {
        characters: ['origin', 'other'].map(id => ({
            chaId: id,
            chats: [{ id: `${id}-room`, message: [] }],
        })),
    }
    state.selected = 0
    state.sendChat.mockReset().mockImplementation(generateReply)
    state.alertNormal.mockClear()
    chatProcessState.busy = false
})

it('shares sequential sending between clear-mode commands and autopilot across navigation and canonical replacement', async () => {
    state.sendChat.mockImplementation(async (...args: Parameters<typeof generateReply>) => {
        const result = await generateReply(...args)
        state.selected = 1
        return result
    })

    await processMultiCommand('/multisend clear|||first|||second | /echo done')

    expect(state.db.characters[0].chats[0].message.map(message => message.data)).toEqual(['second', 'reply:second'])
    expect(state.db.characters[1].chats[0].message).toEqual([])
    expect(state.alertNormal).toHaveBeenCalledWith('done')
    expect(chatProcessState.busy).toBe(false)

    await sendChatBatch(['third', 'fourth'])
    expect(state.db.characters[1].chats[0].message.map(message => message.data)).toEqual([
        'third',
        'reply:third',
        'fourth',
        'reply:fourth',
    ])
    expect(chatProcessState.busy).toBe(false)
})

it('stops a failed batch and releases generation state for the next batch', async () => {
    state.sendChat.mockImplementationOnce(async () => {
        chatProcessState.busy = true
        throw new Error('synthetic generation failure')
    })

    await expect(processMultiCommand('/multisend first|||unsent')).rejects.toThrow('synthetic generation failure')
    expect(state.db.characters[0].chats[0].message.map(message => message.data)).toEqual(['first'])
    expect(chatProcessState.busy).toBe(false)

    await sendChatBatch(['retry'])
    expect(state.db.characters[0].chats[0].message.map(message => message.data)).toEqual([
        'first',
        'retry',
        'reply:retry',
    ])
    expect(chatProcessState.busy).toBe(false)
})
