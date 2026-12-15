import { expect, it, vi } from 'vitest'
import { zip } from '../process/zip'
import { CharXImporter } from '../process/processzip'
import { readCardAssets } from './cardAssets'
import { cardBatchBytes, charXMetadata } from './charx'
import { sha256Hex } from '../hash'

const storage = vi.hoisted(() => ({
    cardAssetInfo: vi.fn(),
    saveCardAssets: vi.fn(),
    getItems: vi.fn(),
}))
vi.mock('./autoStorage', () => ({ forageStorage: { Init: vi.fn(), realStorage: storage, getItems: storage.getItems } }))
vi.mock('../globalApi.svelte', () => ({ AppendableBuffer: class {}, readImage: vi.fn() }))
vi.mock('../util', () => ({ asBuffer: vi.fn() }))
vi.mock('../alert.svelte', () => ({ alertWait: vi.fn() }))

it('imports repeated files once and skips previously stored bytes', async () => {
    const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter())
    const add = (name: string, value: Uint8Array) => writer.add(name, new zip.Uint8ArrayReader(value))
    const image = Uint8Array.of(1, 2, 3)
    const existing = Uint8Array.of(4, 5)
    await add('card.json', new TextEncoder().encode('{"spec":"chara_card_v3"}'))
    await add('assets/a.png', image)
    await add('assets/b.png', image)
    await add('assets/c.png', existing)
    const key = `assets/${await sha256Hex(image)}.png`
    const oldKey = `assets/${await sha256Hex(existing)}.png`
    storage.cardAssetInfo.mockResolvedValueOnce({ sizes: [null, existing.length], needsCompression: false })
    const importer = new CharXImporter()
    await importer.parse(await writer.close())
    expect(importer.assets).toEqual({ 'assets/a.png': key, 'assets/b.png': key, 'assets/c.png': oldKey })
    expect(storage.saveCardAssets).toHaveBeenCalledExactlyOnceWith([{ key, value: image }])
})

it('limits aggregate read size and reuses a repeated key within a batch', async () => {
    storage.cardAssetInfo.mockResolvedValueOnce({ sizes: [cardBatchBytes, 1], needsCompression: false })
    storage.getItems.mockImplementation(async keys => keys.map(key => ({ key, value: Uint8Array.of(key.length) })))
    const a = 'assets/a.png'
    const b = 'assets/bb.png'
    const values = []
    for await (const data of readCardAssets(
        [a, a, b],
        new Map([
            [a, 'a'],
            [b, 'b'],
        ]),
    ))
        values.push(data[0])
    expect(values).toEqual([a.length, a.length, b.length])
    expect(storage.getItems.mock.calls).toEqual([[[a]], [[b]]])
})

it('reports missing asset names together before yielding the first asset', async () => {
    const names = new Map([
        ['assets/a.png', 'first'],
        ['assets/b.png', 'smile'],
        ['assets/c.png', 'wave'],
    ])
    storage.cardAssetInfo.mockResolvedValueOnce({ sizes: [1, null, null], needsCompression: false })
    await expect(readCardAssets([...names.keys()], names).next()).rejects.toThrow('smile, wave')
})

it('preserves PNG text in CharX metadata even for a sliced byte view', () => {
    const png = Uint8Array.of(0, 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 3, 116, 69, 88, 116, 97, 0, 98, 0, 0, 0, 0)
    expect(JSON.parse(charXMetadata(png.subarray(1)))).toEqual({ a: 'b' })
})
