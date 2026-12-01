// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import ColorInput from './ColorInput.svelte'

const mounted: unknown[] = []

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
})

async function openPicker(value: string) {
    const props = $state({ value, oninput: vi.fn(), onchange: vi.fn() })
    const target = document.createElement('div')
    document.body.appendChild(target)
    mounted.push(mount(ColorInput, { target, props }))
    await tick()
    target.querySelector<HTMLButtonElement>('button')!.click()
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull())
    await tick()
    return props
}

async function commitChannel(label: string, channel: string) {
    const input = document.querySelector<HTMLInputElement>(`[role="dialog"] input[aria-label="${label}"]`)!
    input.value = channel
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()
}

async function selectFormat(label: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find(item => item.textContent?.trim() === label)!
    button.click()
    await tick()
}

describe('ColorInput', () => {
    it('leaves the stored value alone when only opened and switching formats', async () => {
        const props = await openPicker('#FFAA00')
        await selectFormat('RGB')
        await selectFormat('HEX')

        expect(props.value).toBe('#FFAA00')
        expect(props.oninput).not.toHaveBeenCalled()
    })

    it.each([
        ['RGB', 'Blue', '128', '#ffaa80'],
        ['HSL', 'Hue', '240', '#0000ff'],
        ['HSB', 'Hue', '120', '#00ff00'],
    ])('stores hex after editing a %s channel', async (format, label, channel, expected) => {
        const props = await openPicker('#ffaa00')
        await selectFormat(format)

        await commitChannel(label, channel)

        expect(props.value).toBe(expected)
    })

    it('fires change once when a picker session that edited the value closes', async () => {
        const props = await openPicker('#ffaa00')
        await selectFormat('RGB')
        await commitChannel('Red', '10')
        await commitChannel('Green', '20')
        expect(props.oninput).toHaveBeenCalledTimes(2)
        expect(props.onchange).not.toHaveBeenCalled()

        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull()

        expect(props.onchange).toHaveBeenCalledTimes(1)
    })
})
