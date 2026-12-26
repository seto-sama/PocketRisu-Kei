// @vitest-environment happy-dom
import { flushSync } from 'svelte'
import { expect, test } from 'vitest'
import { chatFoldedStateMessageIndex, foldChatToMessage } from './globalApi.svelte'
import { setChatPage } from './storage/chatSelection.svelte'
import { DBState, selectCharacter } from './stores.svelte'

test('follows the folded message as the chat changes and forgets it after leaving the room', () => {
  const message = (chatId: string) => ({ role: 'user', data: '', chatId })
  DBState.db = {
    characters: [
      {
        chaId: 'character',
        chats: [
          { id: 'first', message: [message('a'), message('b')] },
          { id: 'second', message: [message('b')] },
        ],
      },
    ],
  } as never
  selectCharacter(0)
  expect(chatFoldedStateMessageIndex.index).toBe(-1)
  foldChatToMessage('b')
  expect(chatFoldedStateMessageIndex.index).toBe(1)
  const [character] = DBState.db.characters
  character.chats[0].message.shift()
  expect(chatFoldedStateMessageIndex.index).toBe(0)
  setChatPage(character, 1)
  flushSync()
  expect(chatFoldedStateMessageIndex.index).toBe(-1)
  setChatPage(character, 0)
  flushSync()
  expect(chatFoldedStateMessageIndex.index).toBe(-1)
})
