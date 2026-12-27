import { language } from 'src/lang'
import { cacheBatches } from '../../shared/cacheStorage.mjs'
import { valuesEqual } from '../../shared/guardedDelta.mjs'
import { messageTranslationKey } from './assistant/messageTranslations'
import { isBusy } from './assistant/room'
import { editMessagesWithUndo } from './chatUndo'
import { requestImmediateSave } from './storage/databaseSave.svelte'
import { isUsableTranslationResult } from './process/revenant/recovery/translationRecovery'
import { sleep } from './sleep'
import { cloneChatValue } from './storage/chatWorkingCopy'
import { getCurrentChat, type character, type Chat, type Database, type Message } from './storage/database.svelte'
import { copyLLMCache, editLLMCacheEntries, getLLMCache } from './translator/translationCache'

interface ReplaceRoom {
  db: Database
  card: character
  chat: Chat
}
export interface ReplaceSource {
  index: number
  message: Message
  data: string
  text: string
  translationKey?: string
}
type ReplaceEdit = ReplaceSource & { after: string }

const renderBatchSize = 20

export const hasCachedTranslations = (db: Database) => !!db.translator && db.translatorType === 'llm'

export function messageSources(chat: Chat): ReplaceSource[] {
  return chat.message.flatMap((message, index) =>
    message.kind ? [] : [{ index, message, data: message.data, text: message.data }],
  )
}

// Rendering off-screen messages can run display scripts that change chat variables.
async function keepingVariables<T>(chat: Chat, render: () => Promise<T>): Promise<T> {
  const before = cloneChatValue(chat.scriptstate)
  try {
    return await render()
  } finally {
    if (!valuesEqual(chat.scriptstate, before)) chat.scriptstate = before
  }
}

export async function translationSources(
  room: ReplaceRoom,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<ReplaceSource[]> {
  const messages = messageSources(room.chat).filter(({ message }) => !message.isComment)
  const sources = new Map<string, ReplaceSource>()
  for (const { batch, processed } of cacheBatches(messages, renderBatchSize)) {
    const keys = await keepingVariables(room.chat, () =>
      Promise.all(batch.map(({ index, data }) => messageTranslationKey(room, index, data))),
    )
    const texts = await Promise.all(keys.map(getLLMCache))
    for (const [i, translationKey] of keys.entries()) {
      if (texts[i] !== null) sources.set(translationKey, { ...batch[i], text: texts[i], translationKey })
    }
    onProgress(processed, messages.length)
    await sleep(0)
    signal.throwIfAborted()
  }
  return [...sources.values()].sort((a, b) => a.index - b.index)
}

// The cache is keyed by message text.
async function keepTranslations(room: ReplaceRoom, edits: ReplaceEdit[]) {
  for (const { batch } of cacheBatches(edits, renderBatchSize)) {
    const keys = await keepingVariables(room.chat, () =>
      Promise.all(
        batch.map(({ index, text, after }) =>
          Promise.all([messageTranslationKey(room, index, text), messageTranslationKey(room, index, after)]),
        ),
      ),
    )
    await Promise.all(
      keys.map(async ([oldKey, newKey]) => {
        if (oldKey !== newKey && (await getLLMCache(newKey)) === null) await copyLLMCache(oldKey, newKey)
      }),
    )
  }
}

function assertCurrent({ chat }: ReplaceRoom, edits: ReplaceEdit[]) {
  const stale = edits.some(({ index, message, data }) => chat.message[index] !== message || message.data !== data)
  if (stale || chat !== getCurrentChat() || isBusy(chat)) throw new Error(language.commandPalette.replaceStale)
}

async function replaceTranslations(room: ReplaceRoom, edits: ReplaceEdit[]) {
  const emptied = edits.find(({ after }) => !isUsableTranslationResult(after))
  if (emptied) throw new Error(language.commandPalette.replaceEmptied(emptied.index + 1))
  const current = await Promise.all(edits.map(({ translationKey }) => getLLMCache(translationKey)))
  if (current.some((text, i) => text !== edits[i].text)) throw new Error(language.commandPalette.replaceStale)
  assertCurrent(room, edits)
  await editLLMCacheEntries(
    edits.map(({ translationKey, text, after }) => ({ key: translationKey, before: text, after })),
    language.commandPalette.replaced,
  )
}

export async function applyReplacement(room: ReplaceRoom, edits: ReplaceEdit[]) {
  const { db, card, chat } = room
  assertCurrent(room, edits)
  if (edits[0].translationKey !== undefined) return replaceTranslations(room, edits)
  if (hasCachedTranslations(db)) {
    await keepTranslations(room, edits)
    assertCurrent(room, edits)
  }
  editMessagesWithUndo(
    card,
    chat,
    edits.map(({ message, after }) => ({ message, content: after })),
    language.commandPalette.replaced(edits.length),
  )
  void requestImmediateSave({ chatTargets: [{ characterId: card.chaId, chatId: chat.id }] })
}
