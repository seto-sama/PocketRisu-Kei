// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { createAttachmentKey } from 'svelte/attachments'
import IconButton from 'src/lib/UI/components/IconButton.svelte'
import { contextAction } from './longtouch'

const mounted: ReturnType<typeof mount>[] = []
const pointer = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1, button: 0 }

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component)))
    document.body.replaceChildren()
    vi.useRealTimers()
})

async function renderButton(title: string, props: Record<string, unknown> = {}, target: HTMLElement = document.body) {
    const onClick = vi.fn()
    mounted.push(mount(IconButton, { target, props: { title, onclick: onClick, ...props } }))
    await tick()
    return { button: document.querySelector<HTMLButtonElement>(`button[aria-label="${title}"]`)!, onClick }
}

function press(target: HTMLElement) {
    target.dispatchEvent(new PointerEvent('pointerdown', pointer))
}

async function release(button: HTMLButtonElement) {
    button.dispatchEvent(new PointerEvent('pointerup', pointer))
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    await tick()
}

function helpText(button: HTMLButtonElement) {
    const id = button.getAttribute('aria-describedby')
    return id ? document.getElementById(id)?.textContent.trim() : undefined
}

describe('touch help', () => {
    it('runs the original action after a short press and release', async () => {
        const { button, onClick } = await renderButton('Help')
        press(button)
        await release(button)
        await vi.advanceTimersByTimeAsync(1000)
        expect(helpText(button)).toBeUndefined()
        expect(onClick).toHaveBeenCalledOnce()
    })

    it('keeps long-press help open until an outside press without activating the buttons', async () => {
        const a = await renderButton('Help A')
        const b = await renderButton('Help B')

        press(a.button)
        await vi.advanceTimersByTimeAsync(1000)
        await release(a.button)
        expect(helpText(a.button)).toBe('Help A')

        press(document.getElementById(a.button.getAttribute('aria-describedby')!)!)
        await tick()
        expect(helpText(a.button)).toBe('Help A')

        press(b.button)
        await tick()
        expect(helpText(a.button)).toBeUndefined()
        expect(helpText(b.button)).toBeUndefined()
        await vi.advanceTimersByTimeAsync(1000)
        await release(b.button)
        expect(helpText(b.button)).toBe('Help B')
        expect(a.onClick).not.toHaveBeenCalled()
        expect(b.onClick).not.toHaveBeenCalled()
    })

    it('gives long-press to the context action instead of help, once even when contextmenu also fires', async () => {
        const onContextAction = vi.fn()
        const { button, onClick } = await renderButton('Own action', {
            [createAttachmentKey()]: contextAction(onContextAction),
        })
        press(button)
        await vi.advanceTimersByTimeAsync(1000)
        button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        await release(button)
        expect(onContextAction).toHaveBeenCalledOnce()
        expect(helpText(button)).toBeUndefined()
        expect(onClick).not.toHaveBeenCalled()

        button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        expect(onContextAction).toHaveBeenCalledTimes(2)
    })

    it('leaves long-press to an enclosing context menu trigger', async () => {
        const menuTrigger = document.body.appendChild(document.createElement('div'))
        menuTrigger.setAttribute('data-context-menu-trigger', '')
        const { button } = await renderButton('In menu', {}, menuTrigger)
        press(button)
        await vi.advanceTimersByTimeAsync(1000)
        await release(button)
        expect(helpText(button)).toBeUndefined()
    })
})
