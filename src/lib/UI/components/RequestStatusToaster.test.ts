// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { toast } from 'svelte-sonner'
import { language } from 'src/lang'
import { toastLayer } from 'src/ts/gui/overlayStack'
import {
  clearStatus,
  endStatus,
  markPhase,
  requestStatuses,
  startStatus,
  stopStatusTimer,
} from 'src/ts/status/requestStatus'
import RequestStatusToaster from './RequestStatusToaster.svelte'
import RequestStatusToast from './RequestStatusToast.svelte'

vi.mock('svelte-sonner', () => ({ toast: { custom: vi.fn(), dismiss: vi.fn() } }))
vi.mock('src/ts/status/requestStatusNavigation', () => ({ navigateToRequestStatusChat: vi.fn() }))

let component: ReturnType<typeof mount> | undefined
let target: HTMLDivElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  target = document.createElement('div')
  document.body.appendChild(target)
})

afterEach(async () => {
  if (component) await unmount(component)
  component = undefined
  for (const id of requestStatuses.keys()) clearStatus(id)
  stopStatusTimer()
  target.remove()
  vi.useRealTimers()
})

function startRequest() {
  startStatus('request', { kind: 'main', label: 'Synthetic request', now: Date.now() })
}

it('keeps a retry visible past the failed attempt dismissal and dismisses an explicitly cleared request', async () => {
  startRequest()
  component = mount(RequestStatusToaster, { target })
  await tick()
  endStatus('request', 'failed', { now: Date.now() })
  await tick()
  await vi.advanceTimersByTimeAsync(2000)
  markPhase('request', 'retrying', Date.now())
  await tick()
  await vi.advanceTimersByTimeAsync(4000)
  expect(toast.dismiss).not.toHaveBeenCalled()
  expect(toast.custom).toHaveBeenCalledOnce()
  expect(requestStatuses.get('request')?.phase).toBe('retrying')
  clearStatus('request')
  await tick()
  expect(toast.dismiss).toHaveBeenCalledWith('req:request')
})

it('cancels the live request through its context menu without activating the toast', async () => {
  const onActivate = vi.fn()
  const onCancel = vi.fn()
  const onFold = vi.fn()
  startStatus('request', { kind: 'main', label: 'Synthetic', now: Date.now(), onActivate, onCancel })
  component = mount(RequestStatusToast, { target, props: { id: 'request', onFold } })
  const button = target.querySelector('button')!
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await tick()
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes(label))
  const cancel = menuItem(language.requestStatus.cancelRequest)!
  expect(Number(cancel.closest<HTMLElement>('[data-risu-overlay-layer]')!.dataset.risuOverlayLayer)).toBeGreaterThan(
    toastLayer,
  )
  cancel.click()
  await tick()
  expect(onCancel).toHaveBeenCalledOnce()
  expect(onActivate).not.toHaveBeenCalled()
  endStatus('request', 'aborted', { now: Date.now() })
  await tick()
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await tick()
  expect(menuItem(language.requestStatus.cancelRequest)).toBeUndefined()
  menuItem(language.requestStatus.fold)!.click()
  expect(onFold).toHaveBeenCalledOnce()
})

it('opens the response on a click but not at the end of a swipe', () => {
  const onActivate = vi.fn(() => true)
  startStatus('request', { kind: 'main', label: 'Synthetic', now: Date.now(), onActivate })
  component = mount(RequestStatusToast, { target, props: { id: 'request', onFold() {} } })
  const button = target.querySelector('button')!
  const release = (clientX: number) => {
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 10 }))
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX }))
  }
  release(60)
  expect(onActivate).not.toHaveBeenCalled()
  release(11)
  expect(onActivate).toHaveBeenCalledOnce()
})

it('folds every toast into the edge handle on a swipe and brings them back on a click', async () => {
  startRequest()
  component = mount(RequestStatusToaster, { target })
  await tick()
  const handle = () => target.querySelector('button')
  expect(handle()).toBeNull()
  const options = vi.mocked(toast.custom).mock.calls[0][1]!
  options.onDismiss!({} as Parameters<NonNullable<typeof options.onDismiss>>[0])
  await tick()
  expect(toast.dismiss).toHaveBeenCalledWith('req:request')
  vi.mocked(toast.custom).mockClear()
  startStatus('second', { kind: 'translate', label: 'Synthetic', now: Date.now() })
  await tick()
  expect(toast.custom).not.toHaveBeenCalled()
  handle()!.click()
  await tick()
  expect(handle()).toBeNull()
  expect(vi.mocked(toast.custom).mock.calls.map(([, options]) => options!.id)).toEqual(['req:request', 'req:second'])
})
