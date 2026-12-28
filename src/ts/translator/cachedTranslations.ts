import { cacheBatches } from '../../../shared/cacheStorage.mjs'
import { valuesEqual } from '../../../shared/guardedDelta.mjs'
import { sleep } from '../sleep'
import { cloneChatValue } from '../storage/chatWorkingCopy'
import type { Chat, Database } from '../storage/database.svelte'
import { getLLMCache } from './translationCache'

export const renderBatchSize = 20

export const hasCachedTranslations = (db: Database) => !!db.translator && db.translatorType === 'llm'

// Rendering off-screen messages can run display scripts that change chat variables.
export async function keepingVariables<T>(chat: Chat, render: () => Promise<T>): Promise<T> {
  const before = cloneChatValue(chat.scriptstate)
  try {
    return await render()
  } finally {
    if (!valuesEqual(chat.scriptstate, before)) chat.scriptstate = before
  }
}

export async function readCachedTranslations<T>(
  chat: Chat,
  items: T[],
  keyOf: (item: T) => Promise<string>,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
) {
  const found: { key: string; text: string | null }[] = []
  for (const { batch, processed } of cacheBatches(items, renderBatchSize)) {
    const keys = await keepingVariables(chat, () => Promise.all(batch.map(keyOf)))
    found.push(...(await Promise.all(keys.map(async key => ({ key, text: await getLLMCache(key) })))))
    onProgress?.(processed, items.length)
    await sleep(0)
    signal?.throwIfAborted()
  }
  return found
}
