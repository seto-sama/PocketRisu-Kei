import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAssetStore, decodeAssetKey } from './assetStore.js'
import { createInlayService } from './inlay.js'
import { tmpdir } from 'node:os'

describe('asset storage routing', () => {
    const values = new Map<string, Buffer>()
    const kvGet = (key: string) => values.get(key) ?? null
    const kvSet = vi.fn((key: string, value: Buffer) => values.set(key, value))
    const { isSafeInlayId } = createInlayService({ inlayDir: tmpdir() })
    const inlayService = {
        isSafeInlayId,
        readInlayAssetPayload: vi.fn(async () => null as Buffer | null),
        readInlayInfoPayload: vi.fn(async () => null as Buffer | null),
        writeInlaySidecar: vi.fn(),
    }
    const store = createAssetStore({ kvGet, kvSet, inlayService,
        kvListWithSizes: (prefix: string) => [...values].filter(([key]) => key.startsWith(prefix))
            .map(([key, value]) => ({ key, size: value.length })),
        queueStorageOperation: operation => operation() })

    beforeEach(() => {
        values.clear()
        vi.clearAllMocks()
    })

    it('returns aligned byte sizes for full cache listings without including values', async () => {
        values.set('cache/a', Buffer.from('abc'))
        values.set('cache/b', Buffer.from('x'))
        values.set('other', Buffer.from('ignored'))
        expect(await store.list({ prefix: 'cache/', withBytes: '1' })).toEqual({
            success: true, content: ['cache/a', 'cache/b'], sizes: [3, 1], total: 2, bytes: 4,
        })
    })

    it('uses files for single and batch inlay reads without reviving obsolete KV values', async () => {
        values.set('inlay/example', Buffer.from('obsolete media'))
        values.set('inlay_info/example', Buffer.from('obsolete sidecar'))
        values.set('assets/example', Buffer.from('stored asset'))
        expect(await store.readMany([...values.keys()])).toEqual([
            { key: 'assets/example', value: values.get('assets/example') },
        ])

        const media = Buffer.from('file payload')
        inlayService.readInlayAssetPayload.mockResolvedValueOnce(media)
        expect(await store.read('inlay/example')).toBe(media)
        const info = Buffer.from('{"name":"file metadata"}')
        inlayService.readInlayInfoPayload.mockResolvedValueOnce(info)
        expect(await store.readMany(['inlay_info/example'])).toEqual([{ key: 'inlay_info/example', value: info }])
    })

    it.each(['inlay/../escape', 'inlay_info/..', 'inlay_thumb/example', 'inlay_video_thumb/example', 'inlay_meta/example'])
    ('rejects invalid, generated or retired storage targets: %s', async key => {
        await expect(store.write(key, Buffer.from('{}'))).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_FILE_PATH' })
        expect(kvSet).not.toHaveBeenCalled()
        expect(inlayService.writeInlaySidecar).not.toHaveBeenCalled()
    })

    it.each(['f', 'ff', '00', 'not-hex'])('rejects malformed encoded keys without decoding a different target: %s', key => {
        expect(() => decodeAssetKey(key)).toThrow(expect.objectContaining({ statusCode: 400, code: 'INVALID_FILE_PATH' }))
    })
})
