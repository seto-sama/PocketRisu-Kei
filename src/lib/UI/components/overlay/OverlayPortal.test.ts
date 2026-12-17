// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import OverlayPortalEscapeHarness from './OverlayPortalEscapeHarness.test.svelte'
import { requestEscapeAction } from 'src/ts/gui/escapeKey'

afterEach(cleanupMounted)

describe('OverlayPortal Escape handling', () => {
  it('closes from Escape even when an inner control stops bubbling', async () => {
    const target = createTarget()
    const onEscape = vi.fn()
    mountTest(OverlayPortalEscapeHarness, { target, props: { onEscape } })
    await tick()
    document.querySelector<HTMLInputElement>('[data-testid="overlay-input"]')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('reports mobile Back Escape as handled', async () => {
    const target = createTarget()
    const onEscape = vi.fn()
    mountTest(OverlayPortalEscapeHarness, { target, props: { onEscape } })
    await tick()
    document.querySelector<HTMLInputElement>('[data-testid="overlay-input"]')!.focus()
    expect(requestEscapeAction()).toBe(true)
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  it('closes exactly one overlay layer per Escape', async () => {
    const onOuterClose = vi.fn()
    const onInnerClose = vi.fn()
    mountTest(OverlayPortalEscapeHarness, { target: document.body, props: { onOuterClose, onInnerClose } })
    await tick()
    expect(requestEscapeAction()).toBe(true)
    await tick()
    expect(onInnerClose).toHaveBeenCalledOnce()
    expect(onOuterClose).not.toHaveBeenCalled()
    expect(requestEscapeAction()).toBe(true)
    await tick()
    expect(onInnerClose).toHaveBeenCalledOnce()
    expect(onOuterClose).toHaveBeenCalledOnce()
  })
})
