import { language } from 'src/lang'
import { navigateToRequestStatusChat } from './status/requestStatusNavigation'
import { forageStorage } from './storage/client'
import { bytesToBase64 } from './util/bytes'

const SHOW_CHARACTER_KEY = 'pocketrisu:notification-show-character'

export const notificationState = $state({
  subscribed: false,
  showCharacter: false,
})

const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const base64Url = (bytes: Uint8Array) =>
  bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

async function registerDevice({ confirm = false, showCharacter = notificationState.showCharacter } = {}) {
  const registration = confirm ? await navigator.serviceWorker.ready : await navigator.serviceWorker.getRegistration()
  let subscription = await registration?.pushManager.getSubscription()
  if (!registration || (!subscription && !confirm)) {
    notificationState.subscribed = false
    return
  }
  const { publicKey } = await forageStorage.fetchPushKey()
  const key = subscription?.options.applicationServerKey
  if (subscription && (!key || base64Url(new Uint8Array(key)) !== publicKey)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
  try {
    await forageStorage.putPushSubscription({
      subscription: subscription.toJSON(),
      labels: language.pushNotification,
      showCharacter,
      confirm,
    })
  } catch (error) {
    // Otherwise it would show as enabled without delivering anything.
    if (confirm) await subscription.unsubscribe()
    throw error
  }
  notificationState.subscribed = true
}

export async function enableNotifications() {
  if (!isSupported()) throw new Error(language.notificationRegistrationFailed)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const permission = await Promise.race([
      Notification.permission === 'default' ? Notification.requestPermission() : Notification.permission,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(language.notificationRegistrationFailed)), 30_000)
      }),
    ])
    if (permission !== 'granted') throw new Error(language.permissionDenied)
  } finally {
    clearTimeout(timer)
  }
  await navigator.serviceWorker.register('/sw.js')
  await registerDevice({ confirm: true })
}

export async function disableNotifications() {
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (subscription) {
    await forageStorage.deletePushSubscription(subscription.endpoint)
    await subscription.unsubscribe()
  }
  notificationState.subscribed = false
}

export async function setNotificationCharacter(show: boolean) {
  if (notificationState.subscribed) await registerDevice({ showCharacter: show })
  notificationState.showCharacter = show
  localStorage.setItem(SHOW_CHARACTER_KEY, show ? '1' : '0')
}

function openChat(chatId: unknown, characterId: unknown) {
  if (typeof chatId === 'string' && typeof characterId === 'string') navigateToRequestStatusChat(chatId, characterId)
}

export async function startNotifications() {
  notificationState.showCharacter = localStorage.getItem(SHOW_CHARACTER_KEY) === '1'
  if (!isSupported()) return
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'open-chat') openChat(event.data.chatId, event.data.characterId)
  })
  const target = new URLSearchParams(location.hash.slice(1))
  if (target.has('chatId')) {
    history.replaceState(history.state, '', location.pathname + location.search)
    openChat(target.get('chatId'), target.get('characterId'))
  }
  // Sessions, server keys and the UI language can change between visits.
  await registerDevice()
}
