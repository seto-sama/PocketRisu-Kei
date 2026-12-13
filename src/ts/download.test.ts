// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { downloadFile, sanitizeFileName } from './download'
import { JsonRecord, jsonArrayBlob, jsonObjectBlob } from './jsonExport'

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
})

it('downloads UTF-8 text and binary slices with deferred object URL cleanup', async () => {
    vi.useFakeTimers()
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
        blobs.push(blob as Blob)
        return `blob:download-${blobs.length}`
    })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const names: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
        names.push(this.download)
    })

    await downloadFile('프리셋.json', '{"name":"한글 🌸"}')
    await downloadFile('image.bin', Uint8Array.of(99, 0, 255, 99).subarray(1, 3))
    await downloadFile('loaded.json', new Blob(['{"already":"loaded"}']))
    expect(await blobs[0].text()).toBe('{"name":"한글 🌸"}')
    expect(new Uint8Array(await blobs[1].arrayBuffer())).toEqual(Uint8Array.of(0, 255))
    expect(await blobs[2].text()).toBe('{"already":"loaded"}')
    expect(names).toEqual(['프리셋.json', 'image.bin', 'loaded.json'])
    expect(revoke).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke.mock.calls).toEqual([['blob:download-1'], ['blob:download-2'], ['blob:download-3']])
})

it('preserves JSON values and escaping across large export chunks', async () => {
    const data = [{ text: '🌱'.repeat(140000) }, undefined, { text: '"\n\\' }]
    const payload = { type: 'test', data, missing: undefined, folders: [] }
    expect(await jsonObjectBlob(payload).text()).toBe(JSON.stringify(payload))
    expect(await jsonObjectBlob({ data: [new JsonRecord(payload)] }).text()).toBe(JSON.stringify({ data: [payload] }))
    expect(await jsonArrayBlob(data.values()).text()).toBe(JSON.stringify(data))
})

it('preserves the export suffix within 255 UTF-8 bytes and avoids device names', () => {
    expect(sanitizeFileName('CON.txt', 'card')).toBe('_CON.txt')
    expect(sanitizeFileName('a/b\0', 'card')).toBe('a_b_')
    expect(sanitizeFileName('🌸'.repeat(100), 'card', '_export.png')).toBe('🌸'.repeat(61) + '_export.png')
})
