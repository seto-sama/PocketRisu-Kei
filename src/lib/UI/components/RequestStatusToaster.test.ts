// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { toast } from 'svelte-sonner'
import { language } from 'src/lang'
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
  startStatus('request', { kind: 'main', label: 'Synthetic', now: Date.now(), onActivate, onCancel })
  component = mount(RequestStatusToast, { target, props: { id: 'request' } })
  const button = target.querySelector('button')!
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await tick()
  const item = document.querySelector<HTMLElement>('[role="menuitem"]')
  expect(item?.textContent).toContain(language.requestStatus.cancelRequest)
  item!.click()
  await tick()
  expect(onCancel).toHaveBeenCalledOnce()
  expect(onActivate).not.toHaveBeenCalled()
  endStatus('request', 'aborted', { now: Date.now() })
  await tick()
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await tick()
  expect(document.querySelector('[role="menuitem"]')).toBeNull()
})
