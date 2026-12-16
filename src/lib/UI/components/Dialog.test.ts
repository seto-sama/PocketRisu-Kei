// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRawSnippet, mount, tick, unmount } from 'svelte'
import Dialog from './Dialog.svelte'
import OverlayStackHarness from './overlay/OverlayStackHarness.test.svelte'
import OverlaySiblingDialogHarness from './overlay/OverlaySiblingDialogHarness.test.svelte'
import DialogStackHarness from './overlay/DialogStackHarness.test.svelte'

const mounted: unknown[] = []

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
})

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

        const component = mount(Dialog, {
            target,
            props: {
                open: true,
                closable: false,
                children: createRawSnippet(() => ({ render: () => '<button>Inside</button>' })),
            },
        })
        mounted.push(component)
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

    it('does not restore trigger focus when the dialog was opened with a pointer', async () => {
        const trigger = await openAndCloseAfter('pointer')
        expect(document.activeElement).not.toBe(trigger)
    })

    it('leaves a keepMounted dialog unmounted before its first opening', async () => {
        mounted.push(
            mount(Dialog, {
                target: document.body,
                props: {
                    keepMounted: true,
                    children: createRawSnippet(() => ({ render: () => '<input />' })),
                },
            }),
        )
        await tick()

        expect(document.querySelector('[role="dialog"]')).toBeNull()
        expect(document.querySelector('input')).toBeNull()
    })

    it("preserves a keepMounted dialog's draft while closed and releases scroll", async () => {
        const component = mount(Dialog, {
            target: document.body,
            props: {
                open: true,
                keepMounted: true,
                closable: false,
                children: createRawSnippet(() => ({ render: () => '<input data-testid="kept" />' })),
            },
        })
        mounted.push(component)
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
        const target = document.createElement('div')
        document.body.appendChild(target)
        const component = mount(Dialog, {
            target,
            props: { open: true, dismissible: false },
        })
        mounted.push(component)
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

    it('focuses the dialog content when it has no interactive controls', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const component = mount(Dialog, {
            target,
            props: { open: true, closable: false },
        })
        mounted.push(component)
        await tick()

        expect(document.activeElement).toBe(document.querySelector('[role="dialog"]'))
    })

    it('tabs through regular controls, help triggers, then close', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const title = createRawSnippet(() => ({
            render: () => '<span data-risu-help role="button" tabindex="0" data-testid="title-help">?</span>',
        }))
        const children = createRawSnippet(() => ({
            render: () => `
                <div>
                    <button data-testid="first-control">First</button>
                    <span data-risu-help role="button" tabindex="0" data-testid="body-help">?</span>
                    <input data-testid="second-control" />
                </div>
            `,
        }))
        const footer = createRawSnippet(() => ({
            render: () => '<button data-testid="footer-control">Footer</button>',
        }))
        const component = mount(Dialog, {
            target,
            props: { open: true, closable: true, title, children, footer },
        })
        mounted.push(component)
        await tick()

        const order = ['first-control', 'second-control', 'footer-control', 'title-help', 'body-help']
        const first = document.querySelector<HTMLElement>('[data-testid="first-control"]')!
        expect(document.activeElement).toBe(first)
        first.focus()
        for (const testId of order.slice(1)) {
            document.activeElement?.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Tab',
                    bubbles: true,
                    cancelable: true,
                }),
            )
            expect(document.activeElement).toBe(document.querySelector(`[data-testid="${testId}"]`))
        }
        document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Tab',
                bubbles: true,
                cancelable: true,
            }),
        )
        expect(document.activeElement).toBe(document.querySelector('[data-risu-dialog-close]'))
    })

    it('closes with Escape by default when outside click closing is enabled', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const onOpenChange = vi.fn()
        const component = mount(Dialog, {
            target,
            props: { open: true, onOpenChange },
        })
        mounted.push(component)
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

    it('routes the close button through the shared close request', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const onOpenChange = vi.fn()
        const component = mount(Dialog, {
            target,
            props: { open: true, onOpenChange },
        })
        mounted.push(component)
        await tick()

        document.querySelector<HTMLButtonElement>('[data-risu-dialog-close]')!.click()
        await tick()

        expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    })

    it('confirms with an unmodified Enter press', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const onConfirm = vi.fn()
        const component = mount(Dialog, {
            target,
            props: { open: true, closable: false, onConfirm },
        })
        mounted.push(component)
        await tick()

        const event = new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            bubbles: true,
            cancelable: true,
        })
        document.querySelector<HTMLElement>('[role="dialog"]')!.dispatchEvent(event)

        expect(event.defaultPrevented).toBe(true)
        expect(onConfirm).toHaveBeenCalledExactlyOnceWith()
    })

    it('ignores IME, repeated, and modified Enter presses', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const onConfirm = vi.fn()
        const component = mount(Dialog, {
            target,
            props: { open: true, closable: false, onConfirm },
        })
        mounted.push(component)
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
        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(DialogStackHarness, { target }))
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
        const target = document.createElement('div')
        document.body.appendChild(target)
        const component = mount(OverlaySiblingDialogHarness, { target })
        mounted.push(component)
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
        const target = document.createElement('div')
        document.body.appendChild(target)
        const onRequestClose = vi.fn()
        const component = mount(Dialog, {
            target,
            props: {
                open: true,
                onRequestClose,
            },
        })
        mounted.push(component)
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

    it('places a select opened from a dialog above its parent dialog', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const component = mount(OverlayStackHarness, { target })
        mounted.push(component)
        await tick()

        document
            .querySelector<HTMLElement>('[data-slot="select-trigger"]')!
            .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        await tick()

        const dialogLayer = Number(document.querySelector<HTMLElement>('[role="dialog"]')?.dataset.risuOverlayLayer)
        const selectLayerRoot = document
            .querySelector<HTMLElement>('[role="listbox"]')
            ?.closest<HTMLElement>('[data-risu-overlay-layer]')
        const selectLayer = Number(selectLayerRoot?.dataset.risuOverlayLayer)
        expect(selectLayer).toBeGreaterThan(dialogLayer)
        expect(Number(selectLayerRoot?.style.zIndex)).toBe(selectLayer)
    })

    it('does not register a plain portal as an overlay', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const component = mount(OverlayStackHarness, { target })
        mounted.push(component)
        await tick()

        const plainPortal = document.querySelector<HTMLElement>('[data-testid="plain-portal"]')!
        expect(plainPortal.parentElement).toBe(document.body)
        expect(plainPortal.closest('[data-risu-overlay-layer]')).toBeNull()
    })

    it('places a dropdown menu above its parent dialog', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const component = mount(OverlayStackHarness, { target })
        mounted.push(component)
        await tick()

        document.querySelector<HTMLButtonElement>('[data-testid="menu-trigger"]')!.click()
        await tick()

        const dialogLayer = Number(document.querySelector<HTMLElement>('[role="dialog"]')?.dataset.risuOverlayLayer)
        const menu = document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]')!
        const menuLayerRoot = menu.closest<HTMLElement>('[data-risu-overlay-layer]')!
        const menuLayer = Number(menuLayerRoot.dataset.risuOverlayLayer)
        expect(menuLayer).toBeGreaterThan(dialogLayer)
        expect(menuLayerRoot.hasAttribute('data-risu-dialog-interactive')).toBe(true)

        document.querySelector<HTMLElement>('[data-slot="dropdown-menu-item"]')!.click()
        await tick()
        expect(document.querySelector('[data-testid="menu-selections"]')?.textContent).toBe('1')
    })
})
