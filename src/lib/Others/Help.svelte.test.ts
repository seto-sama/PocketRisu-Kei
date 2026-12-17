// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, createTarget, mountTest } from 'src/lib/__testMount'
import Help from './Help.svelte'

afterEach(cleanupMounted)

it('links a setting inside formatted help and closes the pinned tooltip when opened', async () => {
  const open = vi.fn()
  const target = createTarget()
  mountTest(Help, {
    target,
    props: { key: 'toggleHypaMemory', settingLink: { label: 'Linked setting', open } },
  })
  await tick()
  const findLink = () => [...document.querySelectorAll('button')].find(el => el.textContent === 'Linked setting')

  target.querySelector<HTMLButtonElement>('[data-risu-help]')!.click()
  await vi.waitFor(() => expect(findLink()).toBeDefined())
  expect(findLink()!.closest('.risu-rich-text')!.querySelector('li')).not.toBeNull()
  findLink()!.click()

  expect(open).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(findLink()).toBeUndefined())
})
