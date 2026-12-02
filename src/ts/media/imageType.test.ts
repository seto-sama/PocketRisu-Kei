import { expect, test } from 'vitest'
import { getImageType } from './imageType'

test('should detect JPEG with trailing data', () => {
    // Character JPEGs append a charx zip after the EOI marker (FF D9).
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9, 0x50, 0x4b, 0x05, 0x06])
    expect(getImageType(jpeg)).toBe('JPEG')
})

test('should detect PNG', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(getImageType(png)).toBe('PNG')
})

test('should detect GIF87a', () => {
    const gif87a = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61])
    expect(getImageType(gif87a)).toBe('GIF')
})

test('should detect GIF89a', () => {
    const gif89a = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
    expect(getImageType(gif89a)).toBe('GIF')
})

test('should detect BMP', () => {
    const bmp = new Uint8Array([0x42, 0x4d, 0x00, 0x00])
    expect(getImageType(bmp)).toBe('BMP')
})

test('should detect AVIF', () => {
    const avif = new Uint8Array([
        0x00,
        0x00,
        0x00,
        0x00,
        0x66,
        0x74,
        0x79,
        0x70,
        0x61,
        0x76,
        0x69,
        0x66,
    ])
    expect(getImageType(avif)).toBe('AVIF')
})

test('should detect WEBP', () => {
    const webp = new Uint8Array([
        0x52,
        0x49,
        0x46,
        0x46,
        0x00,
        0x00,
        0x00,
        0x00,
        0x57,
        0x45,
        0x42,
        0x50,
    ])
    expect(getImageType(webp)).toBe('WEBP')
})

test('should return Unknown for unrecognized format', () => {
    const unknown = new Uint8Array([0x00, 0x01, 0x02, 0x03])
    expect(getImageType(unknown)).toBe('Unknown')
})

test('should return Unknown for empty array', () => {
    const empty = new Uint8Array([])
    expect(getImageType(empty)).toBe('Unknown')
})
