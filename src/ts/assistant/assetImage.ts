import type { AdapterImagePart } from '../preset/adapter/types'
import { imageForModel } from '../media/inlayMetadata'
import { getImageType } from '../media/imageType'
import { forageStorage } from '../storage/client'
import { bytesToBase64 } from '../util/bytes'
import { assetPath, messageInlayIds } from './fields'
import { isLoaded } from './room'
import type { Context } from './types'

// Providers downscale anything larger, so sending more only costs upload and tokens.
const MAX_EDGE = 1568
const MAX_BYTES = 4_000_000
const mimes: Partial<Record<ReturnType<typeof getImageType>, string>> = {
  JPEG: 'image/jpeg',
  PNG: 'image/png',
  GIF: 'image/gif',
  WEBP: 'image/webp',
}

export async function loadAssetImage(ctx: Context, args: unknown) {
  const target = (args as { target?: unknown })?.target
  if (typeof target !== 'string') throw new Error('Invalid tool arguments')
  const image = await encodeImage(new Uint8Array(await forageStorage.getItem(assetPath(ctx, target))))
  return { target, text: 'Image attached below: ' + target, image }
}

export async function loadInlayImage({ history, chat }: Context, args: unknown) {
  const { index, id } = (args ?? {}) as Record<string, unknown>
  const message = history && isLoaded(chat) && typeof index === 'number' && chat.message[index]
  if (!message || typeof id !== 'string' || !messageInlayIds(message).includes(id)) {
    throw new Error('Use an image id and its message index from the open room history')
  }
  const { getInlayAssetBlob, getInlayMeta } = await import('../process/files/inlays')
  const [asset, meta] = await Promise.all([getInlayAssetBlob(id), getInlayMeta(id)])
  if (asset?.type !== 'image') throw new Error('Inlay image unavailable')
  const image = await encodeImage(new Uint8Array(await asset.data.arrayBuffer()))
  const { prompt, negativePrompt, seed } = meta?.imageGeneration ?? {}
  return { target: 'history.' + index, text: JSON.stringify({ index, id, prompt, negativePrompt, seed }), image }
}

export async function encodeImage(
  bytes: Uint8Array<ArrayBuffer>,
  maxEdge = MAX_EDGE,
  // Thumbnails are stored with the conversation, so a small but heavy original (an animated GIF) must not pass through.
  reencode = false,
): Promise<AdapterImagePart> {
  const mime = mimes[getImageType(bytes)]
  const bitmap = await createImageBitmap(new Blob([bytes]))
  try {
    const edge = Math.max(bitmap.width, bitmap.height)
    if (!reencode && mime && edge <= maxEdge && bytes.length <= MAX_BYTES) {
      return { kind: 'image', base64: bytesToBase64(imageForModel(bytes)), mime }
    }
    const scale = Math.min(1, maxEdge / edge)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return { kind: 'image', base64: canvas.toDataURL('image/jpeg', 0.9).split(',')[1], mime: 'image/jpeg' }
  } finally {
    bitmap.close()
  }
}

export const dataUrl = (image: AdapterImagePart) => `data:${image.mime ?? 'image/png'};base64,${image.base64}`
