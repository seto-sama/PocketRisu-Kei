export async function encodeCanvasImage(
    data: Uint8Array,
    format: 'image/webp' | 'image/jpeg',
    maxSide = Infinity,
    quality?: number,
) {
    const url = URL.createObjectURL(new Blob([data as BlobPart]))
    try {
        const image = new Image()
        image.src = url
        await image.decode()
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Unable to get 2D context')
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        const encode = (type: string) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality))
        let blob = await encode(format)
        if (format === 'image/webp' && blob?.type !== format) blob = await encode('image/jpeg')
        if (!blob) throw new Error('Image encoding failed')
        return new Uint8Array(await blob.arrayBuffer())
    } finally {
        URL.revokeObjectURL(url)
    }
}

export function doLossyCompression(data: Uint8Array) {
    return encodeCanvasImage(data, 'image/webp', 3000, 0.75)
}
