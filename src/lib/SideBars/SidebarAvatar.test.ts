// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import SidebarAvatar from './SidebarAvatar.svelte'

afterEach(cleanupMounted)

describe('SidebarAvatar', () => {
  it('activates from Enter and Space as the single button of a sidebar row', async () => {
    const onClick = vi.fn()
    mountTest(SidebarAvatar, { target: document.body, props: { src: '', name: 'Folder', onClick } })
    await tick()
    const button = document.querySelectorAll<HTMLElement>('[role="button"]')
    expect(button).toHaveLength(1)
    for (const key of ['Enter', ' ']) {
      button[0].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    }
    expect(onClick).toHaveBeenCalledTimes(2)
  })
})
