import { readImage } from '../../globalApi.svelte'
import { asBuffer } from '../../util'
import { writeInlayImage } from './inlays'

export async function assetToInlay(assetId: string | undefined, id?: string): Promise<string> {
    if (!assetId) return ''
    const data = await readImage(assetId)
    const extension = assetId.split('.').at(-1) || 'png'
    const url = URL.createObjectURL(new Blob([asBuffer(data)], { type: `image/${extension}` }))
    try {
        const image = new Image()
        image.src = url
        const inlayId = await writeInlayImage(image, { name: assetId, ...(id ? { id } : {}) })
        return inlayId ? `{{inlayed::${inlayId}}}` : ''
    }
    finally {
        URL.revokeObjectURL(url)
    }
}
