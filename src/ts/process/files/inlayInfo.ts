import { forageStorage } from '../../storage/client'
import type { InlayInfo } from '../../storage/inlayInfo'

const PREFIX = 'inlay_info/'
const decoder = new TextDecoder()

// The server normalizes each entry and leaves out unreadable ones.
const decode = (value: Uint8Array) => JSON.parse(decoder.decode(value)) as InlayInfo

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
      result[key.slice(PREFIX.length)] = decode(value)
    }
  } catch {
    /* Metadata failures must not prevent browsing the media. */
  }
  return result
}
