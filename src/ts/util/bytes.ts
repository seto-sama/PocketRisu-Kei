const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export const utf8ToBytes = (text: string): Uint8Array => textEncoder.encode(text)

export const bytesToUtf8 = (bytes: AllowSharedBufferSource): string => textDecoder.decode(bytes)

export function bytesToBase64(bytes: Uint8Array): string {
    let binary = ''
    // Spreading a whole asset into fromCharCode would exceed the argument limit.
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    return btoa(binary)
}

const base64Values = new Int8Array(128).fill(-1)
for (const [index, char] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].entries()) {
    base64Values[char.charCodeAt(0)] = index
}
base64Values['-'.charCodeAt(0)] = 62
base64Values['_'.charCodeAt(0)] = 63

// Matches Buffer's lenient decoding (URL-safe, junk skipped, stops at '='), which shared cards rely on.
export function base64ToBytes(base64: string): Uint8Array {
    const bytes = new Uint8Array(Math.floor((base64.length * 3) / 4))
    let length = 0
    let bits = 0
    let buffer = 0
    for (let i = 0; i < base64.length; i++) {
        const code = base64.charCodeAt(i)
        if (code === 61) break
        const value = code < 128 ? base64Values[code] : -1
        if (value < 0) continue
        buffer = ((buffer << 6) | value) & 0xffffff
        bits += 6
        if (bits >= 8) {
            bits -= 8
            bytes[length++] = (buffer >> bits) & 0xff
        }
    }
    return bytes.subarray(0, length)
}

export function bytesToHex(bytes: Uint8Array): string {
    let hex = ''
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
    return hex
}

// Like Buffer, decoding stops at the first pair that is not hex.
export function hexToBytes(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length >> 1)
    for (let i = 0; i < bytes.length; i++) {
        const pair = hex.slice(i * 2, i * 2 + 2)
        if (!/^[0-9a-f]{2}$/i.test(pair)) return bytes.subarray(0, i)
        bytes[i] = parseInt(pair, 16)
    }
    return bytes
}

const BYTE_UNITS = ['KB', 'MB', 'GB', 'TB']

export function formatBytes(bytes: number): string {
    if (bytes === 0) return '0 KB'
    let unit = 0
    while (unit < BYTE_UNITS.length - 1 && Math.abs(bytes) >= 1024 ** (unit + 2)) unit++
    const value = bytes / 1024 ** (unit + 1)
    // Keep tiny non-empty values distinguishable from zero.
    const shown = unit === 0 && bytes > 0 ? Math.max(value, 0.1) : value
    return `${shown.toFixed(unit >= 2 ? 2 : 1)} ${BYTE_UNITS[unit]}`
}

export function formatWithSize(label: string, bytes: number): string {
    return `${label} (${formatBytes(bytes)})`
}
