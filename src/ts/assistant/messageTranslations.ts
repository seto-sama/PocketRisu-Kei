import { getChatBoundPersona } from '../chatBindingState'
import { ParseMarkdown } from '../parser/parser'
import { parseChatDisplayMessage } from '../process/scripts'
import type { Message } from '../storage/database.svelte'
import { createSimpleCharacter } from '../stores.svelte'
import { getMessageTranslationKey } from '../translator/messageTranslationKey'
import { deleteLLMCache, getLLMCache, setLLMCache } from '../translator/translationCache'
import { isOpenRoom } from './context'
import { isLoaded } from './room'
import type { Context, MessageTranslations } from './types'

export function messageSender({ db, card, chat }: Context, message: Message) {
  return message.role === 'user' ? (getChatBoundPersona(db, chat)?.name ?? db.username) : card.name
}

export function messageTranslationKey(room: Context, index: number, data: string) {
  const message = room.chat.message[index]
  const name = messageSender(room, message)
  const cbsConditions = { firstmsg: false, chatRole: message.role }
  const display = parseChatDisplayMessage(data, { name, chatID: index, cbsConditions })
  return getMessageTranslationKey(display, (text, mode) =>
    ParseMarkdown(text, createSimpleCharacter(room.card), mode, index, cbsConditions),
  )
}

export function createMessageTranslations(): MessageTranslations {
  const loaded = new WeakMap<Message, { data: string; key: string; text: string }>()
  return {
    async load(ctx, indexes) {
      const { db, card, chat } = ctx
      if (db.translatorType !== 'llm' || !isLoaded(chat)) return
      // Cached under what the message displays, which only the open room can tell.
      if (!isOpenRoom({ characterId: card.chaId, roomId: chat.id })) return
      await Promise.all(
        indexes.map(async index => {
          const message = chat.message[index]
          if (!message || message.kind) return
          const data = message.data
          const key = await messageTranslationKey(ctx, index, data)
          const text = await getLLMCache(key)
          if (text === null) loaded.delete(message)
          else loaded.set(message, { data, key, text })
        }),
      )
    },
    get(message) {
      const entry = loaded.get(message)
      return entry?.data === message.data ? entry : undefined
    },
    async set(key, expected, text) {
      if ((await getLLMCache(key)) !== expected) return false
      await setLLMCache(key, text, { undo: true })
      return true
    },
    async link(ctx, message, data, text) {
      const key = await messageTranslationKey(ctx, ctx.chat.message.indexOf(message), data)
      const replaced = await getLLMCache(key)
      await setLLMCache(key, text)
      return { key, replaced }
    },
    async unlink({ key, replaced }, text) {
      if ((await getLLMCache(key)) !== text) return
      await (replaced === null ? deleteLLMCache(key) : setLLMCache(key, replaced))
    },
  }
}
