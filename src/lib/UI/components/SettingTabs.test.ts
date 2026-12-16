// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import SettingTabs from './SettingTabs.svelte'

const mounted: unknown[] = []

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
})

describe('SettingTabs', () => {
    it('moves focus with arrow keys and switches only on Enter', async () => {
        mounted.push(
            mount(SettingTabs, {
                target: document.body,
                props: {
                    tabs: [
                        { label: 'First', value: 0 },
                        { label: 'Second', value: 1, description: 'Help' },
                    ],
                    selected: 0,
                },
            }),
        )
        await tick()
        const [first, second] = document.querySelectorAll<HTMLButtonElement>('[role="tab"]')

        first.focus()
        first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        await tick()
        expect(document.activeElement).toBe(second)
        expect(first.getAttribute('aria-selected')).toBe('true')

        second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        await tick()
        expect(second.getAttribute('aria-selected')).toBe('true')
        expect(first.getAttribute('aria-selected')).toBe('false')
    })
})
