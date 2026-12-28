// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRawSnippet, tick } from 'svelte'
import { toast } from 'svelte-sonner'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import { toastLayer } from 'src/ts/gui/overlayStack'
import Dialog from './Dialog.svelte'
import Root from 'src/Root.svelte'
import OverlaySiblingDialogHarness from './overlay/OverlaySiblingDialogHarness.test.svelte'
import DialogStackHarness from './overlay/DialogStackHarness.test.svelte'

vi.mock('src/App.svelte', () => import('./overlay/OverlayStackHarness.test.svelte'))

afterEach(cleanupMounted)

describe('Dialog', () => {
  async function openAndCloseAfter(modality: 'keyboard' | 'pointer') {
    const target = document.createElement('div')
    const trigger = document.createElement('button')
    document.body.appendChild(target)
    document.body.appendChild(trigger)
    if (modality === 'keyboard') {
      trigger.focus()
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    } else {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      trigger.focus()
    }
    mountTest(Dialog, {
      target,
      props: {
        open: true,
        closable: false,
        children: createRawSnippet(() => ({ render: () => '<button>Inside</button>' })),
      },
    })
    await tick()
    document
      .querySelector<HTMLElement>('[role="dialog"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await tick()
    return trigger
  }

  it('restores trigger focus when the dialog was opened with the keyboard', async () => {
    const trigger = await openAndCloseAfter('keyboard')
    expect(document.activeElement).toBe(trigger)
  })

  it("preserves a keepMounted dialog's draft while closed and releases scroll", async () => {
    mountTest(Dialog, {
      target: document.body,
      props: {
        open: true,
        keepMounted: true,
        closable: false,
        children: createRawSnippet(() => ({ render: () => '<input data-testid="kept" />' })),
      },
    })
    await tick()
    document.querySelector<HTMLInputElement>('[data-testid="kept"]')!.value = 'draft'
    document
      .querySelector<HTMLElement>('[role="dialog"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await tick()
    const input = document.querySelector<HTMLInputElement>('[data-testid="kept"]')
    expect(input?.value).toBe('draft')
    expect(input?.closest('[role="dialog"]')?.hasAttribute('hidden')).toBe(true)
    expect(input?.closest('[role="dialog"]')?.hasAttribute('inert')).toBe(true)
    await expect.poll(() => document.body.style.overflow).not.toBe('hidden')
  })

  it('consumes Escape without closing a non-dismissible dialog', async () => {
    const target = createTarget()
    mountTest(Dialog, { target, props: { open: true, dismissible: false } })
    await tick()
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    document.querySelector<HTMLElement>('[role="dialog"]')!.dispatchEvent(event)
    await tick()
    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('closes with Escape by default when outside click closing is enabled', async () => {
    const target = createTarget()
    const onOpenChange = vi.fn()
    mountTest(Dialog, { target, props: { open: true, onOpenChange } })
    await tick()
    document.querySelector<HTMLElement>('[role="dialog"]')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
    await tick()
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('ignores IME, repeated, and modified Enter presses', async () => {
    const target = createTarget()
    const onConfirm = vi.fn()
    mountTest(Dialog, { target, props: { open: true, closable: false, onConfirm } })
    await tick()
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    for (const init of [
      { isComposing: true },
      { repeat: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      )
    }
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it.each(['Enter', 'Escape'])('handles %s in only the top stacked dialog', async key => {
    const target = createTarget()
    mountTest(DialogStackHarness, { target })
    await tick()
    document
      .querySelector<HTMLElement>('[role="alertdialog"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    await tick()
    expect(document.querySelector('[role="alertdialog"][data-state="open"]')).toBeNull()
    const lower = document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]')!
    expect(lower).not.toBeNull()
    const repeatedKey = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true })
    lower.dispatchEvent(repeatedKey)
    await tick()
    expect(repeatedKey.defaultPrevented).toBe(true)
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBe(lower)
    lower.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    await tick()
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull()
  })

  it('opens a global sibling dialog above an existing portal overlay', async () => {
    const target = createTarget()
    mountTest(OverlaySiblingDialogHarness, { target })
    await tick()
    const parentLayer = Number(
      document
        .querySelector<HTMLElement>('[data-testid="open-sibling-dialog"]')
        ?.closest<HTMLElement>('[data-risu-overlay-layer]')?.dataset.risuOverlayLayer,
    )
    document.querySelector<HTMLButtonElement>('[data-testid="open-sibling-dialog"]')!.click()
    await tick()
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(Number(dialog?.dataset.risuOverlayLayer)).toBeGreaterThan(parentLayer)
  })

  it('intercepts Escape and the close button without closing the dialog', async () => {
    const target = createTarget()
    const onRequestClose = vi.fn()
    mountTest(Dialog, { target, props: { open: true, onRequestClose } })
    await tick()
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    )
    await tick()
    expect(onRequestClose).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('button[data-risu-dialog-close]')!.click()
    await tick()
    expect(onRequestClose).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('stacks a select above its dialog in the same host as toasts', async () => {
    const target = createTarget()
    mountTest(Root, { target })
    await tick()
    toast('Saved')
    document
      .querySelector<HTMLElement>('[data-slot="select-trigger"]')!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await tick()
    const host = target.querySelector('#risu-overlays')!
    expect(host.querySelector('[data-sonner-toaster]')).not.toBeNull()
    toast.dismiss()
    const dialogLayer = Number(host.querySelector<HTMLElement>('[role="dialog"]')?.dataset.risuOverlayLayer)
    const selectLayerRoot = host
      .querySelector<HTMLElement>('[role="listbox"]')
      ?.closest<HTMLElement>('[data-risu-overlay-layer]')
    const selectLayer = Number(selectLayerRoot?.dataset.risuOverlayLayer)
    expect(
      Number(host.querySelector<HTMLElement>('.risu-modal-backdrop')!.style.getPropertyValue('--risu-overlay-z')),
    ).toBe(dialogLayer)
    expect(selectLayer).toBeGreaterThan(dialogLayer)
    expect(selectLayer).toBeLessThan(toastLayer)
    expect(Number(selectLayerRoot?.style.zIndex)).toBe(selectLayer)
  })
})
