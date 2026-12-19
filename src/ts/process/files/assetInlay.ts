import { readImage } from '../../globalApi.svelte'
import { asBuffer } from '../../util'
import { buildInlayReference, writeInlayImage } from './inlays'

/** Returns '' when the asset is missing or unreadable, matching Lua's "no image" result. */
export async function assetToInlay(assetId: string | undefined, id?: string): Promise<string> {
  if (!assetId) return ''
  try {
    const data = await readImage(assetId)
    const extension = assetId.split('.').at(-1) || 'png'
    const inlayId = await writeInlayImage(new Blob([asBuffer(data)], { type: `image/${extension}` }), {
      name: assetId,
      ...(id ? { id } : {}),
    })
    return buildInlayReference(inlayId)
  } catch (error) {
    // A rejection would leave server workflow asset actions waiting on the client.
    console.error('Failed to create an image inlay:', error)
    return ''
  }
}

// The asset ID doubles as the inlay ID, so repeated Lua image calls reuse one inlay.
export function assetImageInlay(assetId: string | undefined): Promise<string> {
  return assetToInlay(assetId, assetId)
}
