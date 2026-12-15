import { language } from 'src/lang'
import { notifyError, notifySuccess } from '../alert.svelte'
import { forageStorage } from '../storage/autoStorage'
import { DBState } from '../stores.svelte'
import { isPrivacyGuardActive } from '../platform'
import type { KeiClipboardCatalog, KeiClipboardEntry } from './keiClipboardTypes'
import { captureClipboardTarget, focusedEditableField, textInputOf } from '../gui/editableField'

export const keiClipboard = $state({ entries: [] as KeiClipboardEntry[] })

export const keiClipboardPicker = $state({ open: false })

let pickerTarget: ((text: string | null) => void) | null = null
let requestQueue: Promise<unknown> = Promise.resolve()
let queuedRefresh: Promise<void> | null = null
let localSequence = 0
const pendingCopies = new Set<string>()
// External copy times are unavailable; use the last time the user left the page.
let lastLeftPageAt = Date.now()
let nativeClipboardPassthrough = false

const TOP_SEEN_KEY = 'pocketrisu:kei-clipboard-top'
const EXTERNAL_SEEN_KEY = 'pocketrisu:kei-clipboard-external'

export function keiClipboardEnabled(): boolean {
    return DBState.db?.keiClipboard !== false
}

export function enableKeiClipboardForPrivacyGuard() {
    DBState.db.keiClipboardBeforePrivacyGuard ??= DBState.db.keiClipboard !== false
    DBState.db.keiClipboard = true
}

// Restore on unguarded startup or roll back a failed guard enable.
export function restoreKeiClipboardAfterPrivacyGuard(): boolean {
    const previous = DBState.db.keiClipboardBeforePrivacyGuard
    if (previous === undefined) return false
    DBState.db.keiClipboard = previous
    delete DBState.db.keiClipboardBeforePrivacyGuard
    return true
}

// Persist fingerprints so OS clipboard text stays out of localStorage.
function fingerprint(text: string): string {
    let hash = 0x811c9dc5
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193)
    }
    return `${text.length}:${(hash >>> 0).toString(36)}`
}

interface SeenMark {
    hash: string
    at: number
}

function readSeen(key: string): SeenMark | null {
    try {
        const parsed = JSON.parse(localStorage.getItem(key) ?? 'null')
        return typeof parsed?.hash === 'string' && typeof parsed?.at === 'number' ? parsed : null
    } catch {
        return null
    }
}

function writeSeen(key: string, mark: SeenMark) {
    try {
        localStorage.setItem(key, JSON.stringify(mark))
    } catch {}
}

// Server acknowledgements preserve the local copy time; re-copying resets it.
function noteTopEntry(copiedNow = false) {
    const top = keiClipboard.entries[0]
    if (!top) return
    const hash = fingerprint(top.text)
    if (copiedNow || readSeen(TOP_SEEN_KEY)?.hash !== hash) writeSeen(TOP_SEEN_KEY, { hash, at: Date.now() })
}

function noteSystemClipboardWrite(text: string) {
    writeSeen(EXTERNAL_SEEN_KEY, { hash: fingerprint(text), at: Date.now() })
}

function noteExternalText(text: string): SeenMark | null {
    if (!text) return null
    const hash = fingerprint(text)
    const previous = readSeen(EXTERNAL_SEEN_KEY)
    if (previous?.hash === hash) return previous
    const mark = { hash, at: lastLeftPageAt }
    writeSeen(EXTERNAL_SEEN_KEY, mark)
    return mark
}

function installCatalog(catalog: KeiClipboardCatalog) {
    // A stale refresh must not displace copies still waiting for acknowledgement.
    const copying = keiClipboard.entries.filter(entry => pendingCopies.has(entry.text))
    keiClipboard.entries = [...copying, ...catalog.entries.filter(entry => !pendingCopies.has(entry.text))]
    noteTopEntry()
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = requestQueue.then(operation)
    requestQueue = run.catch(() => {})
    return run
}

function mutate(operation: () => Promise<KeiClipboardCatalog>) {
    void enqueue(async () => installCatalog(await operation())).catch(reportFailure)
}

function reportFailure(error: unknown) {
    console.error('[kei-clipboard] Request failed', error)
    notifyError(language.keiClipboardSyncFailed, { description: String(error) })
}

export function refreshKeiClipboard(): Promise<void> {
    queuedRefresh ??= enqueue(async () => {
        queuedRefresh = null
        installCatalog(await forageStorage.realStorage.fetchKeiClipboard())
    })
    return queuedRefresh
}

export function addKeiClipboardText(text: string) {
    if (!text) return
    const existing = keiClipboard.entries.find(entry => entry.text === text)
    keiClipboard.entries = [
        { id: `local-${++localSequence}`, text, createdAt: Date.now(), pinned: existing?.pinned ?? false },
        ...keiClipboard.entries.filter(entry => entry.text !== text),
    ]
    noteTopEntry(true)
    pendingCopies.add(text)
    const copiedUnderGuard = isPrivacyGuardActive
    void enqueue(async () => {
        let catalog: KeiClipboardCatalog
        try {
            catalog = await forageStorage.realStorage.addKeiClipboardEntry(text, copiedUnderGuard)
        } finally {
            pendingCopies.delete(text)
        }
        installCatalog(catalog)
    }).catch(reportFailure)
}

export function pinKeiClipboardEntry(entry: KeiClipboardEntry, pinned: boolean) {
    mutate(() => forageStorage.realStorage.pinKeiClipboardEntry(entry.id, pinned))
}

export function removeKeiClipboardEntry(entry: KeiClipboardEntry) {
    keiClipboard.entries = keiClipboard.entries.filter(item => item.id !== entry.id)
    mutate(() => forageStorage.realStorage.deleteKeiClipboardEntry(entry.id))
}

export function clearKeiClipboard() {
    keiClipboard.entries = keiClipboard.entries.filter(entry => entry.pinned)
    mutate(() => forageStorage.realStorage.deleteKeiClipboardEntry())
}

function selectedText(): string {
    const input = textInputOf(document.activeElement)
    if (input) {
        const { selectionStart: start, selectionEnd: end } = input
        return start !== null && end !== null && end > start ? input.value.slice(start, end) : ''
    }
    return window.getSelection()?.toString() ?? ''
}

export async function writeSystemClipboard(text: string): Promise<void> {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text)
            noteSystemClipboardWrite(text)
            return
        }
    } catch {}
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    const previousFocus = document.activeElement as HTMLElement | null
    document.body.appendChild(textarea)
    textarea.select()
    nativeClipboardPassthrough = true
    let copied: boolean
    try {
        copied = document.execCommand('copy')
    } finally {
        nativeClipboardPassthrough = false
        textarea.remove()
        previousFocus?.focus({ preventScroll: true })
    }
    if (!copied) throw new Error('The browser refused to copy to the OS clipboard.')
    noteSystemClipboardWrite(text)
}

export async function copyText(text: string): Promise<void> {
    if (keiClipboardEnabled()) {
        addKeiClipboardText(text)
        return
    }
    await writeSystemClipboard(text)
}

export function copySelectionToSystemClipboard(): boolean {
    const text = selectedText()
    if (!text) return false
    nativeClipboardPassthrough = true
    try {
        if (!document.execCommand('copy')) return false
    } finally {
        nativeClipboardPassthrough = false
    }
    noteSystemClipboardWrite(text)
    notifySuccess(language.copiedToSystemClipboard)
    return true
}

export function openKeiClipboardPicker(element: HTMLElement | null = focusedEditableField()): boolean {
    if (!keiClipboardEnabled()) return false
    // Reopening would retarget the paste at the picker's own search field.
    if (keiClipboardPicker.open) return true
    return openKeiClipboardPickerFor(captureClipboardTarget(element))
}

export function openKeiClipboardPickerFor(target: ((text: string | null) => void) | null): boolean {
    if (!keiClipboardEnabled() || keiClipboardPicker.open) return false
    pickerTarget = target
    keiClipboardPicker.open = true
    void refreshKeiClipboard().catch(reportFailure)
    return true
}

export function applyKeiClipboardChoice(entry: KeiClipboardEntry | null) {
    const target = pickerTarget
    pickerTarget = null
    target?.(entry?.text ?? null)
}

function handleCopy(event: ClipboardEvent) {
    if (nativeClipboardPassthrough || !keiClipboardEnabled() || !event.clipboardData) return
    let text: string
    if (event.defaultPrevented) {
        // Editors may supply their own transfer; keep it off the OS clipboard too.
        text = event.clipboardData.getData('text/plain')
        if (!text) return
        event.clipboardData.clearData()
    } else {
        text = selectedText()
        if (!text) return
        event.preventDefault()
        if (event.type === 'cut' && focusedEditableField()) document.execCommand('delete')
    }
    addKeiClipboardText(text)
}

function handlePaste(event: ClipboardEvent) {
    // Let the synthetic paste reach the editor without intercepting it again.
    if (!event.isTrusted) return
    const data = event.clipboardData
    if (data && Array.from(data.items).some(item => item.kind === 'file')) return
    const text = resolveKeiClipboardPaste(data?.getData('text/plain') ?? '')
    if (text === null) return
    const target = focusedEditableField()
    if (!target) return
    event.preventDefault()
    event.stopImmediatePropagation()
    captureClipboardTarget(target)?.(text)
}

export function resolveKeiClipboardPaste(osText: string): string | null {
    if (!keiClipboardEnabled()) return null
    const external = noteExternalText(osText)
    const top = keiClipboard.entries[0]
    if (!top || (external && external.at > (readSeen(TOP_SEEN_KEY)?.at ?? 0))) return null
    return top.text
}

function notePageLeft() {
    if (document.visibilityState === 'hidden' || !document.hasFocus()) lastLeftPageAt = Date.now()
}

export function installKeiClipboard(): () => void {
    window.addEventListener('blur', notePageLeft)
    document.addEventListener('visibilitychange', notePageLeft)
    window.addEventListener('copy', handleCopy)
    window.addEventListener('cut', handleCopy)
    window.addEventListener('paste', handlePaste, true)
    return () => {
        window.removeEventListener('blur', notePageLeft)
        document.removeEventListener('visibilitychange', notePageLeft)
        window.removeEventListener('copy', handleCopy)
        window.removeEventListener('cut', handleCopy)
        window.removeEventListener('paste', handlePaste, true)
    }
}
