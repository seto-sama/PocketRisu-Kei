import { AppendableBuffer, type LocalWriter, type VirtualWriter } from '../globalApi.svelte'
import { zip } from './zip'
import { encodeCanvasImage } from '../media/compressImage/lossyCompression'
import { alertWait } from '../alert.svelte'

import { CardAssetBatch } from '../storage/cardAssets'
import { maxCardAssetBytes } from '../storage/charx'

export class CharXWriter {
    private zip: zip.ZipWriter<unknown>
    private writer: LocalWriter | WritableStreamDefaultWriter<Uint8Array> | VirtualWriter
    #takenFilenames = new Set<string>()

    constructor(writer: LocalWriter | WritableStreamDefaultWriter<Uint8Array> | VirtualWriter) {
        this.writer = writer
        const output = new WritableStream<Uint8Array>({
            write: data => this.writer.write(data),
            close: () => this.writer.close(),
        })
        this.zip = new zip.ZipWriter(output)
    }

    async init() {}

    async writeJpeg(img: Uint8Array) {
        await this.writer.write(await encodeCanvasImage(img, 'image/jpeg'))
    }

    async write(key: string, data: Uint8Array | string | Blob, level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9) {
        const filename = this.#sanitizeZipFilename(key)
        const reader =
            data instanceof Blob
                ? new zip.BlobReader(data)
                : new zip.Uint8ArrayReader(typeof data === 'string' ? new TextEncoder().encode(data) : data)
        await this.zip.add(filename, reader, {
            compressionMethod: 8,
            level: level ?? 0,
        })
    }

    #sanitizeZipFilename(filename: string) {
        let sanitized = filename.replace(/[<>:"\\|?*\x00-\x1F]/g, '_').replace(/[. ]+$/, '')
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(sanitized)) sanitized = `_${sanitized}`
        if (!sanitized || sanitized === '.' || sanitized === '..') sanitized = `file_${Date.now()}`

        const splitName = sanitized.split('.')
        const extension = splitName.length > 1 ? `.${splitName.pop()}` : ''
        const baseName = splitName.join('.')
        let uniqueName = baseName + extension
        for (let counter = 1; this.#takenFilenames.has(uniqueName); counter++) {
            uniqueName = `${baseName}_${counter}${extension}`
        }
        this.#takenFilenames.add(uniqueName)
        return uniqueName
    }

    async end() {
        await this.zip.close()
    }
}

export class CharXImporter {
    assets: { [key: string]: string } = {}
    cardData: string | undefined
    moduleData: Uint8Array | undefined
    alertInfo = false

    async parse(data: Uint8Array | File | ReadableStream<Uint8Array>) {
        this.assets = Object.create(null)
        this.cardData = undefined
        this.moduleData = undefined
        const reader =
            data instanceof File
                ? new zip.BlobReader(data)
                : data instanceof Uint8Array
                  ? new zip.Uint8ArrayReader(data)
                  : data
        const archive = new zip.ZipReader(reader)
        try {
            await this.#readEntries(archive.getEntriesGenerator())
        } finally {
            await archive.close()
        }
    }

    async #readEntries(entries: AsyncIterable<zip.Entry>) {
        const batch = new CardAssetBatch()
        let loaded = 0
        for await (const entry of entries) {
            if (!('getData' in entry)) continue
            if (entry.filename.endsWith('.json') && entry.filename !== 'card.json') continue
            const declaredSize = entry.uncompressedSize
            const validDeclaredSize =
                typeof declaredSize === 'number' && Number.isSafeInteger(declaredSize) && declaredSize >= 0
                    ? declaredSize
                    : undefined
            if (validDeclaredSize !== undefined && validDeclaredSize > maxCardAssetBytes) {
                continue
            }
            const entrySizeLimit = validDeclaredSize ?? maxCardAssetBytes

            const isAsset =
                entry.filename !== 'card.json' && entry.filename !== 'module.risum' && !entry.filename.endsWith('.json')
            const fixedBuffer = validDeclaredSize === undefined ? undefined : new Uint8Array(validDeclaredSize)
            const appendableBuffer = new AppendableBuffer()
            let length = 0
            let oversized = false
            try {
                await entry.getData(
                    new WritableStream<Uint8Array>({
                        write: chunk => {
                            if (length + chunk.byteLength > entrySizeLimit) {
                                oversized = true
                                throw new Error('ZIP entry exceeds its size limit')
                            }
                            if (fixedBuffer) fixedBuffer.set(chunk, length)
                            else appendableBuffer.append(chunk)
                            length += chunk.byteLength
                        },
                    }),
                )
            } catch (error) {
                if (!oversized || (validDeclaredSize !== undefined && entrySizeLimit < maxCardAssetBytes)) throw error
            }
            if (oversized) continue
            if (validDeclaredSize !== undefined && length !== validDeclaredSize) {
                throw new Error(`ZIP entry size mismatch for ${entry.filename}`)
            }
            const entryData = fixedBuffer ?? appendableBuffer.buffer
            if (entry.filename === 'card.json') {
                this.cardData = new TextDecoder().decode(entryData)
            } else if (entry.filename === 'module.risum') {
                this.moduleData = entryData
            } else if (isAsset) {
                this.assets[entry.filename] = await batch.add(entryData)
                if (this.alertInfo) alertWait(`Loading... (Assets ${++loaded})`)
            }
        }
        await batch.flush()
    }
}
