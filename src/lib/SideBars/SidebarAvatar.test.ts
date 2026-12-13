// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import SidebarAvatar from './SidebarAvatar.svelte'

const mounted: ReturnType<typeof mount>[] = []
afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component)))
    document.body.innerHTML = ''
})

describe('SidebarAvatar', () => {
    it('activates from Enter and Space as the single button of a sidebar row', async () => {
        const onClick = vi.fn()
        mounted.push(mount(SidebarAvatar, { target: document.body, props: { src: '', name: 'Folder', onClick } }))
        await tick()
        const button = document.querySelectorAll<HTMLElement>('[role="button"]')
        expect(button).toHaveLength(1)
        for (const key of ['Enter', ' ']) {
            button[0].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        }
        expect(onClick).toHaveBeenCalledTimes(2)
    })
})
