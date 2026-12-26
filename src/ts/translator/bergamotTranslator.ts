import { createSerialQueue } from '../util/serialQueue'
import { LatencyOptimisedTranslator, TranslatorBacking } from '@browsermt/bergamot-translator'

class CacheDB {
  private readonly storeName = 'cache'
  private async getDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('firefox-translations-models', 1)
      request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = (event.target as IDBOpenDBRequest).result
        if (!db.objectStoreNames.contains(this.storeName)) db.createObjectStore(this.storeName, { keyPath: 'url' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  async load(url: string, checksum: string): Promise<ArrayBuffer | null> {
    const db = await this.getDB()
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(this.storeName, 'readonly')
        const request = transaction.objectStore(this.storeName).get(url)
        request.onsuccess = () => {
          const result = request.result
          resolve(result && result.checksum === checksum ? result.buffer : null)
        }
        request.onerror = () => reject(request.error)
      })
    } finally {
      db.close()
    }
  }
  async save(url: string, checksum: string, buffer: ArrayBuffer): Promise<void> {
    const db = await this.getDB()
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(this.storeName, 'readwrite')
        transaction.objectStore(this.storeName).put({ url, checksum, buffer })
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    } finally {
      db.close()
    }
  }
}

type Release = {
  from: string
  to: string
  version: string
  updated: number
  files: Partial<
    Record<'model' | 'lex' | 'vocab' | 'srcvocab' | 'trgvocab', { name: string; expectedSha256Hash: string }>
  > & {
    config?: { 'gemm-precision': string }
  }
}

class FirefoxBacking extends TranslatorBacking {
  private cache = new CacheDB()

  async loadModelRegistery() {
    const registryUrl =
      'https://raw.githubusercontent.com/mozilla-firefox/firefox/main/services/settings/dumps/main/translations-models.json'
    const modelBaseUrl = 'https://firefox-settings-attachments.cdn.mozilla.net/'
    const modelFileTypes = ['model', 'lex', 'vocab', 'srcvocab', 'trgvocab']
    const res = await fetch(registryUrl, {
      credentials: 'omit',
    })
    if (!res.ok) {
      throw new Error(`Failed to fetch Firefox Translations registry: ${res.status}`)
    }

    const { data } = await res.json()
    const releases = new Map<string, Release>()

    for (const record of data) {
      if (!record.attachment?.location || !modelFileTypes.includes(record.fileType)) {
        continue
      }
      const { location, filename, hash } = record.attachment
      const isSupportedModel = filename?.endsWith('intgemm8.bin') || filename?.endsWith('intgemm.alphas.bin')
      if (record.fileType === 'model' && !isSupportedModel) {
        continue
      }

      const key = `${record.fromLang}:${record.toLang}:${record.version}:${record.filter_expression ?? ''}`
      const group: Release = releases.get(key) ?? {
        from: record.fromLang,
        to: record.toLang,
        version: String(record.version),
        updated: 0,
        files: {},
      }
      group.files[record.fileType] = {
        name: new URL(location, modelBaseUrl).href,
        expectedSha256Hash: hash,
      }
      if (record.fileType === 'model' && filename?.endsWith('intgemm8.bin')) {
        group.files.config = {
          'gemm-precision': 'int8shiftAll',
        }
      }
      group.updated = Math.max(group.updated, record.last_modified ?? 0)
      releases.set(key, group)
    }

    const selected = new Map<string, Release>()
    for (const group of releases.values()) {
      const { files } = group
      if (!files.model || !files.lex || !(files.vocab || (files.srcvocab && files.trgvocab))) {
        continue
      }

      const pairKey = `${group.from}:${group.to}`
      const prev = selected.get(pairKey)
      const order = prev ? group.version.localeCompare(prev.version, 'en', { numeric: true }) : 1
      if (!prev || order > 0 || (order === 0 && group.updated > prev.updated)) {
        selected.set(pairKey, group)
      }
    }

    return Array.from(selected.values(), ({ from, to, files }) => ({ from, to, files }))
  }

  async fetch(url: string, checksum: string, extra?: { signal?: AbortSignal }) {
    // Translation also works when IndexedDB is unavailable.
    const cached = await this.cache.load(url, checksum).catch(() => null)
    if (cached) return cached
    const res = await fetch(url, { credentials: 'omit', signal: extra?.signal })
    if (!res.ok) {
      throw new Error(`Failed to fetch Firefox Translations model (${res.status}): ${url}`)
    }

    const buffer = await res.arrayBuffer()
    await this.cache.save(url, checksum, buffer).catch(() => undefined)
    return buffer
  }
}

let translator: LatencyOptimisedTranslator | null = null
const enqueue = createSerialQueue()

function normalizeLanguage(lang: string): string {
  if (['cn', 'zh', 'zh-CN'].includes(lang)) return 'zh-Hans'
  return lang === 'zh-TW' ? 'zh-Hant' : lang
}

export function bergamotTranslate(text: string, from: string, to: string, html: boolean) {
  return enqueue(async () => {
    translator ??= new LatencyOptimisedTranslator({}, new FirefoxBacking())
    try {
      const result = await translator.translate({
        from: normalizeLanguage(from),
        to: normalizeLanguage(to),
        text,
        html,
      })
      return result.target.text
    } catch (error) {
      const failed = translator
      translator = null
      await failed.delete().catch(() => undefined)
      throw error
    }
  })
}
