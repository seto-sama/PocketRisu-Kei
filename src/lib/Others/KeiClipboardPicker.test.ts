// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import { forageStorage } from 'src/ts/storage/client'
import { openKeiClipboardPickerFor, keiClipboard, keiClipboardPicker } from 'src/ts/clipboard/keiClipboard.svelte'
import { DBState } from 'src/ts/stores.svelte'
import { defaultCommandPaletteAppearance } from 'src/ts/gui/commandPaletteAppearance'
import KeiClipboardPicker from './KeiClipboardPicker.svelte'

const paste = vi.fn()
const newest = { id: 'a', text: 'newest', createdAt: Date.now(), pinned: false }
const older = { id: 'b', text: 'older', createdAt: Date.now() - 1000, pinned: false }

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(forageStorage, 'deleteKeiClipboardEntry').mockResolvedValue({ entries: [older] })
  keiClipboard.entries = [newest, older]
  DBState.db.commandPalette = defaultCommandPaletteAppearance
  vi.spyOn(forageStorage, 'fetchKeiClipboard').mockResolvedValue({ entries: [newest, older] })
  openKeiClipboardPickerFor(paste)
  mountTest(KeiClipboardPicker, { target: document.body })
  await tick()
})

afterEach(async () => {
  await cleanupMounted()
  keiClipboardPicker.open = false
  vi.restoreAllMocks()
  localStorage.clear()
})

function press(key: string, init: KeyboardEventInit = {}) {
  document
    .querySelector('input')!
    .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  return tick()
}

function row(text: string) {
  return [...document.querySelectorAll('[role="option"]')].find(item => item.textContent?.includes(text))
}

describe('KeiClipboardPicker', () => {
  it('pastes the newest entry on a plain Enter even after hovering another', async () => {
    row('older')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    await tick()
    await press('Enter')
    await vi.waitFor(() => expect(paste).toHaveBeenCalledWith(newest.text))
  })

  it('removes the highlighted entry with Shift+Delete and keeps a pasteable highlight', async () => {
    await press('ArrowDown')
    await press('Delete', { shiftKey: true })
    expect(row('newest')).toBeUndefined()
    await press('Enter')
    await vi.waitFor(() => expect(paste).toHaveBeenCalledWith(older.text))
  })
})
