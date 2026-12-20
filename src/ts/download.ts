const OBJECT_URL_REVOKE_DELAY_MS = 10_000

export function replaceInvalidFileNameChars(name: string) {
  return name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
}

export function sanitizeFileName(name: string, fallback: string, suffix = '', prefix = ''): string {
  let stem =
    replaceInvalidFileNameChars(name)
      .trim()
      .replace(/[. ]+$/, '') || fallback
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = '_' + stem
  const encoder = new TextEncoder()
  const budget = 255 - encoder.encode(prefix + suffix).length
  const { read } = encoder.encodeInto(stem, new Uint8Array(budget))
  return prefix + (stem.slice(0, read).replace(/[. ]+$/, '') || fallback) + suffix
}

export function downloadUrl(url: string, name = ''): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
  }
}

export async function downloadFile(name: string, data: Uint8Array | ArrayBuffer | Blob | string): Promise<void> {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  try {
    downloadUrl(url, name)
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS)
  }
}
