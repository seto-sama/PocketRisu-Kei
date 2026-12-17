import { describe, expect, it } from 'vitest'
import { decodeBinaryMessage, encodeBinaryMessage } from './binaryMessage'

describe('JSON metadata with binary payload', () => {
  it('preserves arbitrary bytes, partial UTF-8 and Unicode metadata without text conversion', () => {
    const metadata = { type: 'chunk', offset: 2 ** 40, label: '한글 🌸' }
    const bytes = Uint8Array.of(0, 255, 128, 0xea, 0xb0, 10, 13)
    const encoded = encodeBinaryMessage(metadata, bytes)
    const padded = new Uint8Array(encoded.length + 11)
    padded.set(encoded, 7)
    expect(decodeBinaryMessage(padded.subarray(7, 7 + encoded.length))).toEqual({ metadata, bytes })
    expect(encoded.length).toBe(4 + new TextEncoder().encode(JSON.stringify(metadata)).length + bytes.length)
  })
})
