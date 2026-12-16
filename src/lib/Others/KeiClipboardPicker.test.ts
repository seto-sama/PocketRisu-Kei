// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { language } from 'src/lang'
import { forageStorage } from 'src/ts/storage/autoStorage'
import { applyKeiClipboardChoice, keiClipboard, keiClipboardPicker } from 'src/ts/clipboard/keiClipboard.svelte'
import KeiClipboardPicker from './KeiClipboardPicker.svelte'

vi.mock('src/ts/clipboard/keiClipboard.svelte', async importOriginal => ({
    ...(await importOriginal<typeof import('src/ts/clipboard/keiClipboard.svelte')>()),
    applyKeiClipboardChoice: vi.fn(),
}))

const newest = { id: 'a', text: 'newest', createdAt: Date.now(), pinned: false }
const older = { id: 'b', text: 'older', createdAt: Date.now() - 1000, pinned: false }
let component: ReturnType<typeof mount> | null = null

beforeEach(async () => {
    vi.clearAllMocks()
    await forageStorage.Init()
    vi.spyOn(forageStorage.realStorage, 'deleteKeiClipboardEntry').mockResolvedValue({ entries: [older] })
    vi.spyOn(forageStorage.realStorage, 'pinKeiClipboardEntry').mockResolvedValue({
        entries: [{ ...newest, pinned: true }, older],
    })
    keiClipboard.entries = [newest, older]
    keiClipboardPicker.open = true
    component = mount(KeiClipboardPicker, { target: document.body })
    await tick()
})

afterEach(async () => {
    if (component) await unmount(component)
    component = null
    keiClipboardPicker.open = false
    vi.restoreAllMocks()
    localStorage.clear()
    document.body.replaceChildren()
})

function press(key: string, init: KeyboardEventInit = {}, target: Element = document.querySelector('input')!) {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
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
        await vi.waitFor(() => expect(applyKeiClipboardChoice).toHaveBeenCalledWith(newest))
    })

    it('reveals the highlight on the first arrow and moves it on the next', async () => {
        await press('ArrowDown')
        await press('ArrowDown')
        await press('Enter')
        await vi.waitFor(() => expect(applyKeiClipboardChoice).toHaveBeenCalledWith(older))
    })

    it('removes the highlighted entry with Shift+Delete and keeps a pasteable highlight', async () => {
        await press('ArrowDown')
        await press('Delete', { shiftKey: true })
        expect(row('newest')).toBeUndefined()

        await press('Enter')
        await vi.waitFor(() => expect(applyKeiClipboardChoice).toHaveBeenCalledWith(older))
    })

    it('moves from a row action to the same action of the next row with arrow keys', async () => {
        const [first, second] = document.querySelectorAll<HTMLButtonElement>(
            `button[aria-label="${language.keiClipboardCopyToSystem}"]`,
        )
        first.focus()
        await press('ArrowDown', {}, first)
        expect(document.activeElement).toBe(second)
        document.querySelector('input')!.focus()
        await press('Enter')
        await vi.waitFor(() => expect(applyKeiClipboardChoice).toHaveBeenCalledWith(older))
    })

    it('lets Enter on a row action press that button instead of pasting', async () => {
        const pin = document.querySelector<HTMLButtonElement>(`button[aria-label="${language.keiClipboardPin}"]`)!
        await press('Enter', {}, pin)
        pin.click()
        await tick()
        await expect.poll(() => keiClipboard.entries[0].pinned).toBe(true)
        expect(keiClipboardPicker.open).toBe(true)
        expect(applyKeiClipboardChoice).not.toHaveBeenCalled()
    })
})
