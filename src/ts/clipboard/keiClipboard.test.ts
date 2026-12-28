// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forageStorage } from '../storage/client'
import { installAppInput } from '../hotkey'
import { DBState } from '../stores.svelte'
import * as service from './keiClipboard.svelte'
import type { KeiClipboardCatalog } from './keiClipboardTypes'

const entry = (id: string, text: string, createdAt = 1) => ({ id, text, createdAt, pinned: false })

function deferredCatalog() {
  let resolve!: (catalog: KeiClipboardCatalog) => void
  const promise = new Promise<KeiClipboardCatalog>(done => (resolve = done))
  return { promise, resolve }
}

function trustedPaste(osText: string) {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', osText)
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'isTrusted', { value: true })
  return event
}

let uninstall: () => void

beforeEach(() => {
  DBState.db.keiClipboard = true
  service.keiClipboard.entries = []
  localStorage.clear()
  document.execCommand = vi.fn(() => false)
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000 })
  uninstall = installAppInput()
})

afterEach(() => {
  vi.useRealTimers()
  uninstall()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('Kei clipboard', () => {
  it('does not date an unseen OS clipboard at reload, but notices a changed one', async () => {
    vi.spyOn(forageStorage, 'fetchKeiClipboard').mockResolvedValue({ entries: [entry('a', 'saved')] })
    await service.refreshKeiClipboard()
    const reload = async () => {
      uninstall()
      vi.advanceTimersByTime(1000)
      uninstall = installAppInput()
      await service.refreshKeiClipboard()
    }
    await reload()
    expect(service.resolveKeiClipboardPaste('old')).toBe('saved')
    await reload()
    expect(service.resolveKeiClipboardPaste('new')).toBeNull()
  })

  it.each([
    { entries: [entry('a', 'saved')], expected: 'saved' },
    { entries: [], expected: 'system' },
  ])('pastes "$expected" after loading history if focus stayed put', async ({ entries, expected }) => {
    const pending = deferredCatalog()
    vi.spyOn(forageStorage, 'fetchKeiClipboard').mockReturnValueOnce(pending.promise)
    const refresh = service.refreshKeiClipboard()
    const first = document.body.appendChild(document.createElement('textarea'))
    const second = document.body.appendChild(document.createElement('textarea'))
    first.focus()
    expect(first.dispatchEvent(trustedPaste('system'))).toBe(false)
    await Promise.resolve()
    second.value = 'a b c'
    second.focus()
    second.setSelectionRange(2, 3)
    expect(second.dispatchEvent(trustedPaste('system'))).toBe(false)
    second.setSelectionRange(0, 1)
    pending.resolve({ entries })
    await refresh
    await expect.poll(() => second.value).toBe(`a ${expected} c`)
    expect(first.value).toBe('')
  })

  it('keeps the last copy on top across stale reads and earlier writes', async () => {
    const stale = { entries: [entry('b', 'B'), entry('a', 'A')] }
    const saved = { entries: [entry('a', 'A'), entry('b', 'B')] }
    const stored = deferredCatalog()
    vi.spyOn(forageStorage, 'fetchKeiClipboard').mockResolvedValue(stale)
    const add = vi
      .spyOn(forageStorage, 'addKeiClipboardEntry')
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce(stale)
      .mockReturnValueOnce(stored.promise)
    const refresh = service.refreshKeiClipboard()
    for (const text of ['A', 'B', 'A']) service.addKeiClipboardText(text)
    await refresh
    expect(service.keiClipboard.entries.map(item => item.text)).toEqual(['A', 'B'])
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(3))
    expect(service.resolveKeiClipboardPaste('')).toBe('A')
    stored.resolve(saved)
    await expect.poll(() => service.keiClipboard.entries[0].id).toBe('a')
  })

  it('pastes the newer of the Kei clipboard and the OS clipboard', async () => {
    const stored = deferredCatalog()
    vi.spyOn(forageStorage, 'addKeiClipboardEntry').mockReturnValue(stored.promise)
    const field = document.body.appendChild(document.createElement('textarea'))
    field.focus()
    vi.setSystemTime(2_000)
    service.addKeiClipboardText('kei text')
    vi.setSystemTime(3_000)
    const keiPaste = trustedPaste('copied in another app')
    field.dispatchEvent(keiPaste)
    expect(keiPaste.defaultPrevented).toBe(true)
    expect(field.value).toBe('kei text')

    vi.setSystemTime(4_000)
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    window.dispatchEvent(new Event('blur'))
    vi.setSystemTime(4_500)
    stored.resolve({ entries: [entry('a', 'kei text', 2_000)] })
    await expect.poll(() => service.keiClipboard.entries[0].id).toBe('a')
    vi.setSystemTime(5_000)
    const osPaste = trustedPaste('copied after leaving')
    field.dispatchEvent(osPaste)
    expect(osPaste.defaultPrevented).toBe(false)
  })

  it('restores the user setting after the privacy guard forced it on', () => {
    const db = DBState.db
    db.keiClipboard = false
    service.enableKeiClipboardForPrivacyGuard()
    service.enableKeiClipboardForPrivacyGuard()
    expect(db).toMatchObject({ keiClipboard: true, keiClipboardBeforePrivacyGuard: false })
    expect(service.restoreKeiClipboardAfterPrivacyGuard()).toBe(true)
    expect(db.keiClipboard).toBe(false)
    expect(db).not.toHaveProperty('keiClipboardBeforePrivacyGuard')
  })
})
