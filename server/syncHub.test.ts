import { EventEmitter } from 'node:events'
import { expect, it } from 'vitest'
import { createSyncHub } from './syncHub.js'

class Socket extends EventEmitter {
  readyState = 1
  send() {}
  focus(focused: boolean) {
    this.emit('message', Buffer.from(JSON.stringify({ type: 'focus', focused })))
  }
}

it('counts a client as focused until it says otherwise or disconnects', () => {
  const hub = createSyncHub()
  const [phone, desktop] = [new Socket(), new Socket()]
  hub.handleSyncConnection(phone, null, 'phone')
  hub.handleSyncConnection(desktop, null, 'desktop')
  expect(hub.isAnyClientFocused()).toBe(false)
  phone.focus(true)
  desktop.focus(true)
  phone.focus(false)
  expect(hub.isAnyClientFocused()).toBe(true)
  desktop.emit('close')
  expect(hub.isAnyClientFocused()).toBe(false)
  phone.emit('close')
})
