// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import ConfirmationDialogs from './ConfirmationDialogs.svelte'
import { alertConfirm, alertState } from 'src/ts/alert.svelte'

vi.mock('src/ts/log', () => ({ addLog: vi.fn() }))
vi.mock('src/ts/log-capture', () => ({ nativeConsoleError: vi.fn() }))
vi.mock('src/ts/globalApi.svelte', () => ({ openURL: vi.fn() }))

let component: ReturnType<typeof mount>

beforeEach(async () => {
  localStorage.clear()
  const target = document.createElement('div')
  document.body.appendChild(target)
  component = mount(ConfirmationDialogs, { target })
  await tick()
})

afterEach(async () => {
  for (const dialog of alertState.confirmations) dialog.complete(false)
  await tick()
  await unmount(component)
  document.body.replaceChildren()
})

function dialogs() {
  return [...document.querySelectorAll<HTMLElement>('[role="alertdialog"][data-state="open"]')]
}

async function key(key: string, repeat = false) {
  dialogs()
    .at(-1)!
    .dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }))
  await tick()
}

it('gives each concurrent confirmation its own result and consumes one Enter per window', async () => {
  const firstResult = vi.fn()
  const first = alertConfirm('First').then(firstResult)
  const second = alertConfirm('Second')
  await tick()
  expect(dialogs()).toHaveLength(2)
  await key('Enter')
  await expect(second).resolves.toBe(true)
  expect(firstResult).not.toHaveBeenCalled()
  expect(dialogs()).toHaveLength(1)
  expect(dialogs()[0].textContent).toContain('First')
  await key('Enter', true)
  expect(firstResult).not.toHaveBeenCalled()
  await key('Escape')
  await first
  expect(firstResult).toHaveBeenCalledExactlyOnceWith(false)
  expect(dialogs()).toHaveLength(0)
})
