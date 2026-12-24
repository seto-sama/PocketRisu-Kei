import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getChatPage, setChatPage } from 'src/ts/storage/chatSelection.svelte'
import { navigateToChatMessage, navigateToStoredMessage } from './chatMessageNavigation'

const mocks = vi.hoisted(() => ({
  changeChar: vi.fn(),
  changeChatTo: vi.fn(),
  messageScroll: { target: null },
  db: {
    characters: [
      {
        chaId: 'character-1',
        chats: [
          {
            id: 'room-1',
            message: [{ chatId: 'message-1', role: 'char', data: 'hello' }],
          },
          {
            id: 'room-2',
            message: [{ chatId: 'message-2', role: 'char', data: 'second' }],
          },
        ],
      },
    ],
  },
}))

const selection = vi.hoisted(() => ({ selId: -1 }))

vi.mock('./storage/chatStorage', () => ({ ensureChatHydrated: async (card, index) => card.chats[index] }))
vi.mock('./characters', () => ({ changeChar: mocks.changeChar }))
vi.mock('./globalApi.svelte', () => ({ changeChatTo: mocks.changeChatTo }))
vi.mock('./stores.svelte', () => ({
  DBState: { db: mocks.db },
  selIdState: selection,
  messageScroll: mocks.messageScroll,
}))

describe('shared chat message navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.messageScroll.target = null
    selection.selId = -1
    setChatPage(mocks.db.characters[0], 0)
  })

  it('queues a room-identified request before activating another character', () => {
    mocks.changeChar.mockImplementationOnce(() => {
      expect(mocks.messageScroll.target).toMatchObject({
        characterId: 'character-1',
        chatId: 'room-2',
        messageId: 'message-2',
      })
      expect(getChatPage(mocks.db.characters[0])).toBe(1)
    })
    expect(
      navigateToChatMessage({
        characterId: 'character-1',
        chatIndex: 1,
        messageIndex: 0,
        exact: false,
      }),
    ).toBe(true)
    expect(getChatPage(mocks.db.characters[0])).toBe(1)
    expect(mocks.changeChar).toHaveBeenCalledWith('character-1')
    expect(mocks.changeChatTo).not.toHaveBeenCalled()
  })

  it('locates a search hit by ID and skips a message that disappeared', async () => {
    const hit = {
      characterId: 'character-1',
      chatId: 'room-2',
      messageId: 'message-2',
      before: '',
      match: 'second',
      after: '',
    }
    expect(await navigateToStoredMessage({ ...hit, messageId: 'gone' })).toBe(false)
    expect(mocks.changeChar).not.toHaveBeenCalled()
    expect(await navigateToStoredMessage(hit)).toBe(true)
    expect(mocks.messageScroll.target).toMatchObject({ index: 0, chatId: 'room-2', excerpt: { match: 'second' } })
  })

  it('switches only the room when its character is already active', () => {
    selection.selId = 0
    navigateToChatMessage({ characterId: 'character-1', chatIndex: 1, messageIndex: 0 })
    expect(mocks.changeChar).not.toHaveBeenCalled()
    expect(mocks.changeChatTo).toHaveBeenCalledWith(1)
  })
})
