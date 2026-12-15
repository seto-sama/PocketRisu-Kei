import { LatencyOptimisedTranslator, TranslatorBacking } from '@browsermt/bergamot-translator'
import { asBuffer } from '../util'

class CacheDB {
    private readonly dbName: string
    private readonly storeName: string = 'cache'

    constructor(dbName: string = 'cache') {
        this.dbName = dbName
    }

    private async getDB(): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, 1)

            request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
                const db = (event.target as IDBOpenDBRequest).result
                if (!db.objectStoreNames.contains(this.storeName)) {
                    db.createObjectStore(this.storeName, { keyPath: 'url' })
                }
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

    async clear(): Promise<void> {
        const db = await this.getDB()
        try {
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                transaction.objectStore(this.storeName).clear()

                transaction.oncomplete = () => resolve()
                transaction.onerror = () => reject(transaction.error)
                transaction.onabort = () => reject(transaction.error)
            })
        } finally {
            db.close()
        }
    }
}

class FirefoxBacking extends TranslatorBacking {
    private cache: CacheDB

    constructor(options?) {
        const registryUrl =
            'https://raw.githubusercontent.com/mozilla/firefox-translations-models/refs/heads/main/registry.json'
        options = options || {}
        options.registryUrl = options.registryUrl || registryUrl
        super(options)
        this.cache = new CacheDB('firefox-translations-models')
    }

    async loadModelRegistery() {
        const modelUrl =
            'https://media.githubusercontent.com/media/mozilla/firefox-translations-models/refs/heads/main/models'
        const registry = await super.loadModelRegistery()
        for (const entry of registry) {
            for (const name in entry.files) {
                const file = entry.files[name]
                file.name = `${modelUrl}/${file.modelType}/${entry.from}${entry.to}/${file.name}.gz`
            }
        }
        return registry
    }

    async fetch(url, checksum, _extra) {
        const cacheBuffer = await this.cache.load(url, checksum)
        if (cacheBuffer) {
            return cacheBuffer
        }
        const res = await fetch(url, {
            credentials: 'omit',
        })
        const buffer = await res.arrayBuffer()
        const decomp = await decompressGZip(buffer)
        await this.cache.save(url, checksum, asBuffer(decomp))
        return decomp
    }
}

async function decompressGZip(buffer: ArrayBuffer) {
    const stream = new Response(buffer).body.pipeThrough(new DecompressionStream('gzip'))
    return await new Response(stream).arrayBuffer()
}

let translator = null
let translateTask = null

export async function bergamotTranslate(text: string, from: string, to: string, html: boolean | null) {
    translator ??= new LatencyOptimisedTranslator({}, new FirefoxBacking())
    const result = await (translateTask = translate())
    return result.target.text

    // Queue calls so the shared translator only handles one request at a time.
    async function translate() {
        await translateTask
        return translator.translate({
            from: from,
            to: to,
            text: text,
            html: html,
        })
    }
}
