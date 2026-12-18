import { sha256Hex } from '../../../hash'
import type { Chat, Message } from '../../../storage/database.svelte'
import { cloneChatValue } from '../../../storage/chatWorkingCopy'
import { setMessageContent } from '../../../storage/messageContent'
import type { LuaCoreMessage } from '../../luaCore'
import type { RevenantLuaLlmOperation } from '../operations'

type MessageContent = Pick<Message, 'role' | 'data'>

function contentHash(message: MessageContent) {
  return sha256Hex(JSON.stringify([message.role, message.data]))
}

// Capture only the first value of each touched message, even if Lua edits it repeatedly.
export function trackLuaMessages() {
  const originals = new Map<string, MessageContent | undefined>()
  return {
    trackMessageWrite({ chatId, role, data }: LuaCoreMessage, added: boolean) {
      if (chatId && role && data !== undefined && !originals.has(chatId)) {
        originals.set(chatId, added ? undefined : { role, data })
      }
    },
    async snapshot(chat: Chat) {
      if (!originals.size) return
      const writes = []
      for (const message of chat.message) {
        const id = message.chatId
        if (!id || !originals.has(id)) continue
        const before = originals.get(id)
        if (before?.role === message.role && before.data === message.data) continue
        writes.push({ chatId: id, before, afterHash: await contentHash(message) })
      }
      return writes.length ? writes : undefined
    },
  }
}

export async function prepareLuaReplayChat(chat: Chat, context: RevenantLuaLlmOperation) {
  const writes = context.messageWrites
  if (!writes?.length) return { chat }
  // Rewind on a copy so a failed replay leaves the persisted progress intact.
  const base = cloneChatValue(chat)
  const replay = structuredClone(base)
  const byId = new Map(writes.map(write => [write.chatId, write]))
  const messages: Message[] = []
  for (const message of replay.message) {
    const write = message.chatId && byId.get(message.chatId)
    if (write) {
      byId.delete(write.chatId)
      const { before, afterHash } = write
      if (before?.role !== message.role || before.data !== message.data) {
        if ((await contentHash(message)) !== afterHash) return
        if (!before) continue
        message.role = before.role
        setMessageContent(message, before.data)
      }
    }
    messages.push(message)
  }
  if (Array.from(byId.values()).some(write => write.before)) return
  replay.message = messages
  return { chat: replay, base }
}
