import { describe, expect, it } from 'vitest'
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib'
import { encodeRisuSaveBlocks, encodeRisuSaveLegacy, encodeRisuSavePayload } from '../testSupport/compat/encode'
import { decodeRisuSave, encodeRisuSave } from './risuSave.js'

const magicCompressedHeader = Uint8Array.of(0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 8)
const magicStreamCompressedHeader = Uint8Array.of(0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 9)

describe('decodeRisuSave', () => {
    it('assigns legacy preset IDs during decode', async () => {
        const decoded = await decodeRisuSave(encodeRisuSaveLegacy({
            characters: [], botPresets: [{ name: 'Legacy' }], personas: [{ id: 'existing', name: 'Persona' }],
        }))
        expect(decoded.botPresets[0].id).toEqual(expect.any(String))
        expect(decoded.personas[0].id).toBe('existing')
    })

    it('rejects REMOTE saves with actionable conversion guidance', async () => {
        await expect(decodeRisuSave(encodeRisuSaveBlocks([{
            type: 6, name: 'character-id', data: Buffer.from(JSON.stringify({ v: 1, type: 2, name: 'character-id' })),
        }]))).rejects.toMatchObject({
            code: 'UNSUPPORTED_REMOTE_SAVE',
            message: expect.stringContaining('Disable Remote Saving in RisuAI'),
        })
    })

    it('skips a SaveKV block on its own, reports it and keeps the rest', async () => {
        const skippedBlocks: string[] = []
        const decoded = await decodeRisuSave(encodeRisuSaveBlocks([
            { type: 1, name: 'root', data: Buffer.from('{"username":"kept"}') },
            { type: 12, name: 'kv:example', compressed: true, data: Buffer.from('bad gzip') },
            { type: 2, name: 'char-1', data: Buffer.from('{"chaId":"char-1","chats":[]}') },
        ]), { skippedBlocks })
        expect(decoded).toMatchObject({ username: 'kept', characters: [{ chaId: 'char-1' }] })
        expect(skippedBlocks).toEqual(['kv:example'])
    })

    it('leaves missing preset defaults to the client database normalizer', async () => {
        const decoded = await decodeRisuSave(encodeRisuSaveBlocks([{ type: 1, name: 'root', data: Buffer.from('{}') }]))

        expect(decoded.characters).toEqual([])
        expect(decoded).not.toHaveProperty('botPresets')
        expect(decoded.botPresetsId).toBe(0)
    })

    it('reports processed bytes while compressing compatible portable saves', async () => {
        const database = { characters: [], language: 'ko', globalNote: '백업 데이터'.repeat(100_000) }
        const progress: Array<[number, number]> = []
        const encoded = await encodeRisuSave(database, (bytes: number, total: number) => progress.push([bytes, total]))

        expect(Array.from(encoded.subarray(0, magicCompressedHeader.length))).toEqual(Array.from(magicCompressedHeader))
        expect(Array.from(encoded.subarray(magicCompressedHeader.length, magicCompressedHeader.length + 2))).toEqual([0x1f, 0x8b])
        const total = progress.at(-1)![1]
        expect(progress[0]).toEqual([0, total])
        expect(progress.at(-1)).toEqual([total, total])
        expect(progress.some(([bytes]) => bytes > 0 && bytes < total)).toBe(true)
        expect(progress.every(([bytes, size], i) => size === total && bytes >= (progress[i - 1]?.[0] ?? 0))).toBe(true)
        await expect(decodeRisuSave(encoded)).resolves.toMatchObject(database)
    })

    it('keeps valid data when a compressed plugin block is corrupt', async () => {
        const data = encodeRisuSaveBlocks([
            { type: 1, name: 'root', data: Buffer.from('{}') },
            { type: 11, name: 'pluginStorage', compressed: true, data: gzipSync(Buffer.from('{"key":"value"}')) },
            { type: 11, name: 'pluginStorage', compressed: true, data: Buffer.from('bad gzip') },
        ])
        await expect(decodeRisuSave(data)).resolves.toMatchObject({ pluginCustomStorage: { key: 'value' } })
    })

    it.each([
        ['gzip', magicCompressedHeader, gzipSync],
        ['zlib', magicCompressedHeader, deflateSync],
        ['raw deflate', magicCompressedHeader, deflateRawSync],
        ['gzip stream', magicStreamCompressedHeader, gzipSync],
    ] as const)('decodes %s saves', async (_format, header, compress) => {
        const database = { characters: [], language: 'ko' }
        const encoded = Buffer.concat([header, compress(encodeRisuSavePayload(database))])
        await expect(decodeRisuSave(encoded)).resolves.toMatchObject(database)
    })
})
