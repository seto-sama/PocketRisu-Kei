import type {
  Chat,
  Message,
  MessageGenerationInfo,
  MessagePresetInfo,
  MessageSwipeMetadata,
} from '../../../storage/database.svelte.ts'
import type { RevenantRerollSnapshot } from '../types.ts'
import { setMessageContent } from '../../../storage/messageContent.ts'

export interface GenerationMessageTargetOptions {
  messageChatId: string
  characterId: string
  generationInfo?: MessageGenerationInfo
  promptInfo?: MessagePresetInfo
  rerollSnapshot?: RevenantRerollSnapshot
}

function metadataFromMessage(message: Message): MessageSwipeMetadata {
  return {
    chatId: message.chatId,
    time: message.time,
    generationInfo: message.generationInfo ? structuredClone(message.generationInfo) : undefined,
    promptInfo: message.promptInfo ? structuredClone(message.promptInfo) : undefined,
  }
}

/** Legacy message-level diagnostics belong to the last swipe. */
export function buildRerollSwipeMetadata(message: Message, next: MessageSwipeMetadata): MessageSwipeMetadata[] {
  const swipeCount = Array.isArray(message.swipes) ? message.swipes.length : 1
  const existing = Array.isArray(message.swipeMetadata)
    ? structuredClone(message.swipeMetadata.slice(0, swipeCount))
    : []
  while (existing.length < swipeCount) existing.push({})
  if (!message.swipeMetadata) existing[swipeCount - 1] = metadataFromMessage(message)
  existing.push(structuredClone(next))
  return existing
}

export function getActiveSwipeMetadata(message: Message): MessageSwipeMetadata | undefined {
  if (!Array.isArray(message.swipeMetadata) || message.swipeMetadata.length === 0) return undefined
  const index = Array.isArray(message.swipes) ? (message.swipeId ?? 0) : 0
  if (index < 0 || index >= message.swipeMetadata.length) return undefined
  return message.swipeMetadata[index]
}

/** Keep reroll content in both the selected swipe and message view. */
export function setGenerationMessageContent(message: Message, content: string): void {
  delete message.isRecovering
  delete message.recoveryDisplayData
  setMessageContent(message, content)
}

export function beginGenerationMessageProjection(
  chat: Chat,
  options: GenerationMessageTargetOptions,
): { message: Message; index: number } {
  const target = ensureGenerationMessageTarget(chat, options)
  target.message.isRecovering = true
  return target
}

/** Rebuild a missing placeholder after refresh to preserve streamed output. */
export function ensureGenerationMessageTarget(
  chat: Chat,
  options: GenerationMessageTargetOptions,
): { message: Message; index: number } {
  const existingIndex = chat.message.findIndex(message => message?.chatId === options.messageChatId)
  if (existingIndex >= 0) return { message: chat.message[existingIndex], index: existingIndex }
  const blank: Message = {
    role: 'char',
    data: '',
    saying: options.characterId,
    time: Date.now(),
    chatId: options.messageChatId,
    generationInfo: options.generationInfo,
    promptInfo: options.promptInfo,
  }
  if (!options.rerollSnapshot) {
    chat.message.push(blank)
    return { message: blank, index: chat.message.length - 1 }
  }
  const { targetMessage: target, targetIndex } = options.rerollSnapshot
  const previousSwipes = Array.isArray(target.swipes) ? [...target.swipes] : [target.data]
  const placeholder: Message = {
    ...structuredClone(target),
    ...blank,
    swipes: [...previousSwipes, ''],
    swipeId: previousSwipes.length,
    swipeMetadata: buildRerollSwipeMetadata(target, {
      chatId: options.messageChatId,
      time: blank.time,
      generationInfo: options.generationInfo,
      promptInfo: options.promptInfo,
    }),
  }
  const insertIndex = Math.min(Math.max(0, targetIndex), chat.message.length)
  chat.message.splice(insertIndex, chat.message.length, placeholder)
  return { message: placeholder, index: insertIndex }
}
