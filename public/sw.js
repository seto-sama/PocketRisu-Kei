self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))

// Firefox loads notification icons without cookies, so the avatar is inlined.
async function avatarIcon(path) {
  const response = await fetch(path, { mode: 'same-origin', signal: AbortSignal.timeout(3000) })
  if (!response.ok) return
  const image = await createImageBitmap(await response.blob())
  const size = 96
  const canvas = new OffscreenCanvas(size, size)
  try {
    const edge = Math.min(image.width, image.height)
    const x = (image.width - edge) / 2
    const y = (image.height - edge) / 2
    const ctx = canvas.getContext('2d')
    ctx.roundRect(0, 0, size, size, 9)
    ctx.clip()
    ctx.drawImage(image, x, y, edge, edge, 0, 0, size, size)
  } finally {
    image.close()
  }
  const png = await canvas.convertToBlob()
  return 'data:image/png;base64,' + btoa(String.fromCharCode(...new Uint8Array(await png.arrayBuffer())))
}

async function showPush({ title, body, icon, tag, characterId, chatId }) {
  const avatar = icon && (await avatarIcon(icon).catch(() => null))
  return self.registration.showNotification(title || 'PocketRisu Kei', {
    body,
    tag,
    renotify: true,
    icon: avatar || '/logo_192.png',
    data: chatId ? { characterId, chatId } : null,
  })
}

self.addEventListener('push', event => event.waitUntil(showPush(event.data.json())))

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const chat = event.notification.data
  event.waitUntil(
    (async () => {
      const [client] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (!client) return self.clients.openWindow(chat ? `/#${new URLSearchParams(chat)}` : '/')
      if (chat) client.postMessage({ type: 'open-chat', ...chat })
      return client.focus()
    })(),
  )
})
