import { forageStorage } from '../../storage/client'
import { isInlayMediaType } from '../../../../shared/inlayTypes.mjs'
import { isRecord } from '../../util/isRecord'
import { normalizeInlayInfo, type InlayInfo } from '../../storage/inlayInfo'

const PREFIX = 'inlay_info/'
const decoder = new TextDecoder()

function decode(id: string, value: Uint8Array): InlayInfo | null {
  const raw: unknown = JSON.parse(decoder.decode(value))
  if (!isRecord(raw)) return null
  const info = normalizeInlayInfo(id, raw)
  return isInlayMediaType(info.type) ? { ...info, type: info.type } : null
}

export async function getInlayInfo(id: string): Promise<InlayInfo | null> {
  try {
    const value = await forageStorage.getItem(PREFIX + id)
    return value?.length ? decode(id, value) : null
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
        const id = key.slice(PREFIX.length)
        const info = decode(id, value)
        if (info) result[id] = info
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
