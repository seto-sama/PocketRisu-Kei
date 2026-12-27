import { language } from 'src/lang'
import { notifyError, notifySuccess } from '../alert.svelte'
import { forageStorage } from '../storage/client'
import { DBState } from '../stores.svelte'
import { hashText } from '../hash'
import { isPrivacyGuardActive } from '../platform'
import type { KeiClipboardCatalog, KeiClipboardEntry } from './keiClipboardTypes'
import { captureClipboardTarget, focusedEditableField, textInputOf } from '../gui/editableField'

export const keiClipboard = $state({ entries: [] as KeiClipboardEntry[] })
type ClipboardTarget = ReturnType<typeof captureClipboardTarget>
export const keiClipboardPicker = $state({ open: false, target: null as ClipboardTarget })
let requestQueue = Promise.resolve()
let queuedRefresh: Promise<void> | null = null
let activeRefresh: Promise<void> | null = null
let localSequence = 0
const pendingCopies = new Map<string, string>()
let lastLeftPageAt = 0
let nativeClipboardPassthrough = false
const TOP_SEEN_KEY = 'pocketrisu:kei-clipboard-top'
const EXTERNAL_SEEN_KEY = 'pocketrisu:kei-clipboard-external'

export function keiClipboardEnabled(): boolean {
  return DBState.db?.keiClipboard !== false
}

export function enableKeiClipboardForPrivacyGuard() {
  DBState.db.keiClipboardBeforePrivacyGuard ??= keiClipboardEnabled()
  DBState.db.keiClipboard = true
}

export function restoreKeiClipboardAfterPrivacyGuard(): boolean {
  const previous = DBState.db.keiClipboardBeforePrivacyGuard
  if (previous === undefined) return false
  DBState.db.keiClipboard = previous
  delete DBState.db.keiClipboardBeforePrivacyGuard
  return true
}

// Persist hashes so OS clipboard text stays out of localStorage.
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

function writeSeen(key: string, hash: string, at = Date.now()) {
  try {
    localStorage.setItem(key, JSON.stringify({ hash, at }))
  } catch {}
  return at
}

// Server acknowledgements must preserve the original copy time.
function seenAt(key: string, text: string, at: number) {
  const hash = hashText(text)
  const previous = readSeen(key)
  return previous?.hash === hash ? previous.at : writeSeen(key, hash, at)
}

function installCatalog(catalog: KeiClipboardCatalog) {
  const copying = keiClipboard.entries.filter(entry => pendingCopies.has(entry.text))
  keiClipboard.entries = [...copying, ...catalog.entries.filter(entry => !pendingCopies.has(entry.text))]
  const top = keiClipboard.entries[0]
  if (top) seenAt(TOP_SEEN_KEY, top.text, Date.now())
}

type ClipboardRequest = () => Promise<KeiClipboardCatalog>

function enqueue(request: ClipboardRequest) {
  const run = requestQueue.then(request).then(installCatalog)
  requestQueue = run.catch(() => {})
  return run
}

function mutate(request: ClipboardRequest) {
  void enqueue(request).catch(reportKeiClipboardFailure)
}

export function reportKeiClipboardFailure(error: unknown) {
  console.error('[kei-clipboard] Request failed', error)
  notifyError(language.keiClipboardSyncFailed, { description: String(error) })
}

export function refreshKeiClipboard(): Promise<void> {
  // Changes during a fetch require a second read.
  queuedRefresh ??= enqueue(() => {
    activeRefresh = queuedRefresh
    queuedRefresh = null
    return forageStorage.fetchKeiClipboard()
  }).finally(() => {
    activeRefresh = null
  })
  return queuedRefresh
}

export function addKeiClipboardText(text: string) {
  if (!text) return
  const id = `local-${++localSequence}`
  const existing = keiClipboard.entries.find(entry => entry.text === text)
  keiClipboard.entries = [
    { id, text, createdAt: Date.now(), pinned: existing?.pinned ?? false },
    ...keiClipboard.entries.filter(entry => entry.text !== text),
  ]
  writeSeen(TOP_SEEN_KEY, hashText(text))
  pendingCopies.set(text, id)
  mutate(async () => {
    try {
      return await forageStorage.addKeiClipboardEntry(text, isPrivacyGuardActive)
    } finally {
      if (pendingCopies.get(text) === id) pendingCopies.delete(text)
    }
  })
}

export function pinKeiClipboardEntry(entry: KeiClipboardEntry, pinned: boolean) {
  mutate(() => forageStorage.pinKeiClipboardEntry(entry.id, pinned))
}

export function removeKeiClipboardEntry(entry: KeiClipboardEntry) {
  keiClipboard.entries = keiClipboard.entries.filter(item => item.id !== entry.id)
  mutate(() => forageStorage.deleteKeiClipboardEntry(entry.id))
}

export function clearKeiClipboard() {
  keiClipboard.entries = keiClipboard.entries.filter(entry => entry.pinned)
  mutate(() => forageStorage.deleteKeiClipboardEntry())
}

function selectedText(): string {
  const input = textInputOf(document.activeElement)
  if (input) {
    const { selectionStart: start, selectionEnd: end } = input
    return start !== null && end !== null && end > start ? input.value.slice(start, end) : ''
  }
  return window.getSelection()?.toString() ?? ''
}

function copyNativeSelection(text: string) {
  nativeClipboardPassthrough = true
  try {
    if (!document.execCommand('copy')) return false
    writeSeen(EXTERNAL_SEEN_KEY, hashText(text))
    return true
  } finally {
    nativeClipboardPassthrough = false
  }
}

export async function writeSystemClipboard(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      writeSeen(EXTERNAL_SEEN_KEY, hashText(text))
      return
    }
  } catch {}
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.cssText = 'position:fixed;opacity:0'
  const previousFocus = document.activeElement as HTMLElement | null
  document.body.appendChild(textarea)
  textarea.select()
  try {
    if (!copyNativeSelection(text)) throw new Error('The browser refused to copy to the OS clipboard.')
  } finally {
    textarea.remove()
    previousFocus?.focus({ preventScroll: true })
  }
}

export async function copyText(text: string): Promise<void> {
  return keiClipboardEnabled() ? addKeiClipboardText(text) : writeSystemClipboard(text)
}

export async function notifyCopied(copy: Promise<void>, message = language.copied): Promise<void> {
  try {
    await copy
    notifySuccess(message)
  } catch (error) {
    notifyError(String(error))
  }
}

export function copySelectionToSystemClipboard(): boolean {
  const text = selectedText()
  if (!text || !copyNativeSelection(text)) return false
  notifySuccess(language.copiedToSystemClipboard)
  return true
}

export function openKeiClipboardPicker(element: HTMLElement | null = focusedEditableField()): boolean {
  if (!keiClipboardEnabled()) return false
  // Reopening would retarget the paste at the picker's own search field.
  if (keiClipboardPicker.open || document.activeElement?.closest('[data-kei-clipboard-picker]')) return true
  return openKeiClipboardPickerFor(captureClipboardTarget(element))
}

export function openKeiClipboardPickerFor(target: ClipboardTarget): boolean {
  if (!keiClipboardEnabled() || keiClipboardPicker.open) return false
  keiClipboardPicker.target = target
  keiClipboardPicker.open = true
  return true
}

export function applyKeiClipboardChoice(entry: KeiClipboardEntry | null, target: ClipboardTarget) {
  if (target) target(entry?.text ?? null)
  else if (entry) {
    addKeiClipboardText(entry.text)
    notifySuccess(language.copied)
  }
}

function handleCopy(event: ClipboardEvent) {
  if (nativeClipboardPassthrough || !keiClipboardEnabled() || !event.clipboardData) return
  const text = event.defaultPrevented ? event.clipboardData.getData('text/plain') : selectedText()
  if (!text) return
  // Keep editor-supplied transfers off the OS clipboard too.
  if (event.defaultPrevented) event.clipboardData.clearData()
  else {
    event.preventDefault()
    if (event.type === 'cut' && focusedEditableField()) document.execCommand('delete')
  }
  addKeiClipboardText(text)
}

async function handlePaste(event: ClipboardEvent) {
  // Let the synthetic paste reach the editor without intercepting it again.
  if (!event.isTrusted) return
  const data = event.clipboardData
  if (data && Array.from(data.items).some(item => item.kind === 'file')) return
  const target = focusedEditableField()
  if (!target) return
  const osText = data?.getData('text/plain') ?? ''
  const paste = resolveKeiClipboardPaste(osText)
  if (paste === null) return
  event.preventDefault()
  event.stopImmediatePropagation()
  const text = typeof paste === 'string' ? paste : ((await paste) ?? osText)
  if (text && focusedEditableField() === target) captureClipboardTarget(target)?.(text)
}

export function resolveKeiClipboardPaste(osText: string) {
  if (!keiClipboardEnabled()) return null
  const externalAt = osText ? seenAt(EXTERNAL_SEEN_KEY, osText, lastLeftPageAt) : 0
  function latest() {
    if (externalAt > (readSeen(TOP_SEEN_KEY)?.at ?? 0)) return null
    return keiClipboard.entries[0]?.text ?? null
  }
  const pending = activeRefresh ?? queuedRefresh
  return pending && !keiClipboard.entries.length ? pending.then(latest, () => null) : latest()
}

function notePageLeft() {
  if (document.visibilityState === 'hidden' || !document.hasFocus()) lastLeftPageAt = Date.now()
}

export function installKeiClipboard(): () => void {
  // Without a previous hash, reloading says nothing about when the OS text changed.
  lastLeftPageAt = readSeen(EXTERNAL_SEEN_KEY) ? Date.now() : 0
  const controller = new AbortController()
  const { signal } = controller
  window.addEventListener('blur', notePageLeft, { signal })
  document.addEventListener('visibilitychange', notePageLeft, { signal })
  window.addEventListener('copy', handleCopy, { signal })
  window.addEventListener('cut', handleCopy, { signal })
  window.addEventListener('paste', handlePaste, { signal, capture: true })
  return () => controller.abort()
}
