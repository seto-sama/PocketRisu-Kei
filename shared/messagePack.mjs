// msgpackr reuses its largest output buffer, even after the caller releases the encoded bytes.
export function createMessagePackEncoder(Packr) {
    const packer = new Packr({ useRecords: false })
    return value => {
        const bytes = packer.pack(value)
        if (bytes.buffer.byteLength > 1024 * 1024) {
            packer.useBuffer(typeof Buffer === 'undefined' ? new Uint8Array(8192) : Buffer.alloc(8192))
        }
        return bytes
    }
}
