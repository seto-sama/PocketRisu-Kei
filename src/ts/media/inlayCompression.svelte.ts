import { language } from 'src/lang'
import { notifyError, notifySuccess } from '../alert.svelte'
import { getSyncClientId } from '../storage/nodeStorage'
import { formatBytes } from '../util/bytes'

export type InlayCompressionStatus = {
    running: boolean
    current: number
    total: number
    compressed: number
    skipped: number
    totalSaved: number
    error: string | null
}

export type InlayCompressionSettings = {
    size: string
    format: string
    lossy: boolean
    quality: number
}

export const inlayCompressionState = $state<InlayCompressionStatus & { requesting: boolean }>({
    requesting: false,
    running: false,
    current: 0,
    total: 0,
    compressed: 0,
    skipped: 0,
    totalSaved: 0,
    error: null,
})

let statusRevision = 0
let awaitingResult = false

export function formatInlaySizeChange(savedBytes: number): string {
    if (savedBytes === 0) return '0 B'
    return `${savedBytes > 0 ? '-' : '+'}${formatBytes(Math.abs(savedBytes))}`
}

function applyStatus({ running, current, total, compressed, skipped, totalSaved, error }: InlayCompressionStatus) {
    const finished = awaitingResult && inlayCompressionState.running && !running
    Object.assign(inlayCompressionState, { running, current, total, compressed, skipped, totalSaved, error })
    if (!finished) return

    awaitingResult = false
    if (error) notifyError(`Error: ${error}`)
    else
        notifySuccess(
            `${language.inlayCompressDone}: ${compressed}${language.inlayCompressCount}, ${language.inlaySizeChange} ${formatInlaySizeChange(totalSaved)}`,
        )
}

export function updateInlayCompressionFromSync(status: InlayCompressionStatus) {
    statusRevision++
    applyStatus(status)
}

export async function refreshInlayCompressionStatus(): Promise<void> {
    const revision = ++statusRevision
    const response = await fetch('/api/assets/inlays/compression')
    if (!response.ok) throw new Error(`Failed to fetch inlay compression status (${response.status})`)
    const status = (await response.json()) as InlayCompressionStatus
    // A WebSocket update received meanwhile is newer than this snapshot.
    if (revision === statusRevision) applyStatus(status)
}

export async function startInlayCompression(settings: InlayCompressionSettings): Promise<void> {
    inlayCompressionState.requesting = true
    // Armed before the request so a job that ends before the response still reports.
    awaitingResult = true
    const revision = statusRevision
    try {
        const response = await fetch('/api/assets/inlays/compression', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-sync-client-id': getSyncClientId(),
            },
            body: JSON.stringify(settings),
        })
        if (response.status === 409) {
            awaitingResult = false
            return
        }
        if (!response.ok) throw new Error((await response.text()) || `Request failed (${response.status})`)
        if (revision === statusRevision) inlayCompressionState.running = true
    } catch (error) {
        awaitingResult = false
        notifyError(`Error: ${error instanceof Error ? error.message : error}`)
    } finally {
        inlayCompressionState.requesting = false
    }
}
