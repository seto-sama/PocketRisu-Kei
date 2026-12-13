const OBJECT_URL_REVOKE_DELAY_MS = 10_000

export function sanitizeFileName(name: string, fallback: string): string {
    return name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim().replace(/[. ]+$/, '') || fallback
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
