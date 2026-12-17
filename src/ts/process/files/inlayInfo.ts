import { forageStorage } from '../../storage/client'
import type { InlayInfo } from '../../storage/inlayInfo'

const PREFIX = 'inlay_info/'
const decode = (value: Uint8Array) => JSON.parse(new TextDecoder().decode(value)) as InlayInfo

export async function getInlayInfo(id: string): Promise<InlayInfo | null> {
  try {
    const value = await forageStorage.getItem(PREFIX + id)
    return value?.length ? decode(value) : null
  } catch {
    return null
  }
}

export async function getInlayInfosBatch(ids: string[]): Promise<Record<string, InlayInfo>> {
  if (!ids.length) return {}
  const result: Record<string, InlayInfo> = {}
  try {
    for (const { key, value } of await forageStorage.getItems(ids.map(id => PREFIX + id))) {
      try {
        result[key.slice(PREFIX.length)] = decode(value)
      } catch {
        /* One malformed sidecar must not hide the rest of the gallery. */
      }
    }
  } catch {
    /* Metadata failures must not prevent browsing the media. */
  }
  return result
}

export async function updateInlayInfo(id: string, patch: Partial<InlayInfo>): Promise<void> {
  await forageStorage.setItem(PREFIX + id, new TextEncoder().encode(JSON.stringify(patch)))
}
