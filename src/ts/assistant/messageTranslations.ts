import { getChatBoundPersona } from '../chatBindingState'
import { ParseMarkdown } from '../parser/parser'
import { parseChatDisplayMessage } from '../process/scripts'
import type { Message } from '../storage/database.svelte'
import { createSimpleCharacter } from '../stores.svelte'
import { getMessageTranslationKey } from '../translator/messageTranslationKey'
import { deleteLLMCache, getLLMCache, setLLMCache } from '../translator/translationCache'
import { getEnabledModules } from '../process/moduleSelection'
import { parseRegexScript } from '../process/regexScriptCore'
import { historyIndexes, regexGroups } from './fields'
import { isLoaded } from './room'
import type { Context, MessageTranslations } from './types'

// Finding a translation renders its message, and an @@inject script writes what it renders into the message.
function writesOnDisplay({ db, card, chat }: Context) {
  if (db.translateBeforeHTMLFormatting) return false
  const groups = Object.values(regexGroups({ db, card, chat }, getEnabledModules(db, card, chat)))
  return groups
    .flatMap(scripts => scripts ?? [])
    .some(script => {
      return (
        script.type === 'editdisplay' &&
        (script.out?.startsWith('@@inject') || parseRegexScript(script).actions.includes('inject'))
      )
    })
}

export function createMessageTranslations(): MessageTranslations & {
  load: (ctx: Context, offset: number) => Promise<void>
} {
  const loaded = new WeakMap<Message, { data: string; key: string; text: string }>()
  // Mirrors the sender name and conditions the chat renders a message with.
  function keyFor({ db, card, chat }: Context, index: number, data: string) {
    const message = chat.message[index]
    const name = message.role === 'user' ? (getChatBoundPersona(db, chat)?.name ?? db.username) : card.name
    const cbsConditions = { firstmsg: false, chatRole: message.role }
    const display = parseChatDisplayMessage(data, { name, chatID: index, cbsConditions })
    return getMessageTranslationKey(display, (text, mode) =>
      ParseMarkdown(text, createSimpleCharacter(card), mode, index, cbsConditions),
    )
  }
  return {
    // Loads the history page read_structure is about to list.
    async load(ctx, offset) {
      const { db, chat } = ctx
      if (db.translatorType !== 'llm' || !isLoaded(chat) || writesOnDisplay(ctx)) return
      await Promise.all(
        historyIndexes(chat, offset).map(async index => {
          const message = chat.message[index]
          if (message.kind) return
          const data = message.data
          const key = await keyFor(ctx, index, data)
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
      if (writesOnDisplay(ctx)) return
      const key = await keyFor(ctx, ctx.chat.message.indexOf(message), data)
      const replaced = await getLLMCache(key)
      await setLLMCache(key, text)
      return async () => {
        if ((await getLLMCache(key)) !== text) return
        await (replaced === null ? deleteLLMCache(key) : setLLMCache(key, replaced))
      }
    },
  }
}
