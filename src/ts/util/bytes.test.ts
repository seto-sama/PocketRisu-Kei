import { Buffer } from 'buffer'
import { expect, it } from 'vitest'
import { base64ToBytes, bytesToBase64, bytesToHex, bytesToUtf8, hexToBytes, utf8ToBytes } from './bytes'

it('round-trips large binary assets with Buffer-compatible encoding', () => {
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) % 256)
    const base64 = bytesToBase64(bytes)
    expect(base64).toBe(Buffer.from(bytes).toString('base64'))
    expect(base64ToBytes(base64)).toEqual(bytes)
})

it('decodes malformed base64 exactly like Buffer', () => {
    const alphabet = 'ABCxyz019+/-_= \n$.'
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
    const samples = ['YQ$', 'YQ==Yg==', '-__-AQ', '+//+\nAQ']
    for (let i = 0; i < 300; i++) {
        samples.push(
            Array.from(
                { length: Math.floor(random() * 24) },
                () => alphabet[Math.floor(random() * alphabet.length)],
            ).join(''),
        )
    }
    for (const text of samples) {
        expect(base64ToBytes(text), JSON.stringify(text)).toEqual(new Uint8Array(Buffer.from(text, 'base64')))
    }
})

it('round-trips UTF-8 text through hex and stops at the first non-hex pair', () => {
    const text = '.a{content:"한글"}'
    expect(bytesToUtf8(hexToBytes(bytesToHex(utf8ToBytes(text))))).toBe(text)
    expect(hexToBytes('41zz42')).toEqual(Uint8Array.of(0x41))
})
