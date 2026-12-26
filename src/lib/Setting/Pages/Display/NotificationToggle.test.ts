// @vitest-environment happy-dom
import { mount, tick, unmount } from 'svelte'
import { afterEach, expect, it, vi } from 'vitest'
import { language } from 'src/lang'
import { notificationState, startNotifications } from 'src/ts/pushNotifications.svelte'
import { notifyError } from 'src/ts/alert.svelte'
import { forageStorage } from 'src/ts/storage/client'
import { notificationItems } from 'src/ts/setting/displaySettingsData.svelte'
import SettingRenderer from '../../SettingRenderer.svelte'
import NotificationToggle from './NotificationToggle.svelte'

vi.mock('src/ts/alert.svelte', () => ({ notifyError: vi.fn() }))
vi.mock('src/ts/status/requestStatusNavigation', () => ({ navigateToRequestStatusChat: vi.fn() }))
vi.mock('src/ts/storage/client', () => ({
  forageStorage: {
    fetchPushKey: async () => ({ publicKey: 'AQ' }),
    putPushSubscription: vi.fn(),
    deletePushSubscription: vi.fn(),
  },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  notificationState.subscribed = false
  notificationState.showCharacter = false
  localStorage.clear()
})

function mockBrowser(subscribed = false) {
  const requestPermission = vi.fn().mockResolvedValue('granted')
  const subscription = {
    endpoint: 'https://example.org/push',
    options: { applicationServerKey: Uint8Array.of(1).buffer },
    toJSON: () => ({}),
    unsubscribe: vi.fn(),
  }
  const pushManager = {
    getSubscription: async () => (subscribed ? subscription : null),
    subscribe: vi.fn(async () => {
      subscribed = true
      return subscription
    }),
  }
  const serviceWorker = {
    addEventListener: vi.fn(),
    register: vi.fn().mockResolvedValue({ pushManager }),
    ready: Promise.resolve({ pushManager }),
    getRegistration: async () => ({ pushManager }),
  }
  vi.stubGlobal('Notification', { permission: 'default', requestPermission })
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('navigator', { serviceWorker })
  return { requestPermission, subscription, subscribe: pushManager.subscribe }
}

const items = notificationItems.filter(item => item.component === NotificationToggle)
const mountToggles = () => mount(SettingRenderer, { target: document.body, props: { items } })
const characterRow = () => document.querySelector('[data-setting-id="sound.notificationCharacter"]')

it.each([false, true])('refreshes only existing subscriptions on startup (subscribed=%s)', async subscribed => {
  const { requestPermission, subscribe } = mockBrowser(subscribed)
  await startNotifications()
  expect(notificationState.subscribed).toBe(subscribed)
  expect(requestPermission).not.toHaveBeenCalled()
  expect(subscribe).not.toHaveBeenCalled()
  if (subscribed) {
    expect(forageStorage.putPushSubscription).toHaveBeenCalledWith(expect.objectContaining({ confirm: false }))
  } else expect(forageStorage.putPushSubscription).not.toHaveBeenCalled()
})

it('keeps the pending state across navigation and allows retry if the permission prompt stalls', async () => {
  vi.useFakeTimers()
  const { requestPermission } = mockBrowser()
  requestPermission.mockReturnValueOnce(new Promise(() => {}))
  const first = mountToggles()
  await tick()
  document.querySelector('button')!.click()
  expect(requestPermission).toHaveBeenCalledOnce()
  await unmount(first)
  const component = mountToggles()
  const button = document.querySelector('button')!
  await tick()
  expect(button.disabled).toBe(true)
  expect(characterRow()).toBeNull()
  expect(document.body.textContent).toContain(language.notificationRegistering)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(notifyError).toHaveBeenCalledWith(language.notificationRegistrationFailed)
  expect(button.disabled).toBe(false)
  expect(button.getAttribute('aria-checked')).toBe('false')
  button.click()
  await vi.advanceTimersByTimeAsync(0)
  expect(forageStorage.putPushSubscription).toHaveBeenCalledOnce()
  await unmount(component)
})

it('allows retry after denial and registers this device', async () => {
  const { requestPermission, subscribe, subscription } = mockBrowser()
  requestPermission.mockResolvedValueOnce('denied')
  const component = mountToggles()
  const button = document.querySelector('button')!
  await tick()
  expect(characterRow()).toBeNull()
  button.click()
  await vi.waitFor(() => expect(notifyError).toHaveBeenCalledWith(language.permissionDenied))
  expect(button.getAttribute('aria-checked')).toBe('false')
  expect(characterRow()).toBeNull()
  button.click()
  await vi.waitFor(() => expect(forageStorage.putPushSubscription).toHaveBeenCalledOnce())
  expect(button.getAttribute('aria-checked')).toBe('true')
  expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'AQ' })
  expect(forageStorage.putPushSubscription).toHaveBeenCalledWith(expect.objectContaining({ confirm: true }))
  const character = characterRow()!.querySelector('button')!
  character.click()
  await vi.waitFor(() => expect(forageStorage.putPushSubscription).toHaveBeenCalledTimes(2))
  expect(forageStorage.putPushSubscription).toHaveBeenLastCalledWith(expect.objectContaining({ showCharacter: true }))
  vi.mocked(forageStorage.putPushSubscription).mockRejectedValueOnce(new Error('offline'))
  character.click()
  await vi.waitFor(() => expect(notifyError).toHaveBeenCalledWith('offline'))
  expect(character.getAttribute('aria-checked')).toBe('true')
  button.click()
  await vi.waitFor(() => expect(subscription.unsubscribe).toHaveBeenCalledOnce())
  expect(button.getAttribute('aria-checked')).toBe('false')
  expect(characterRow()).toBeNull()
  await unmount(component)
})
