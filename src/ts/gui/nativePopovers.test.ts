// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { dismissPopover, installOverlayHost } from './nativePopovers'
import { acquireOverlayLayer } from './overlayStack'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

// happy-dom has the popover attribute but no top layer.
function popover(mode: string) {
  const element = document.body.appendChild(document.createElement('div'))
  element.popover = mode
  element.showPopover = source => {
    element.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'open', source: source?.source }))
    element.hidden = false
  }
  element.hidePopover = () => (element.hidden = true)
  vi.spyOn(element, 'matches').mockImplementation(selector => selector === ':popover-open' && !element.hidden)
  return element
}

it('keeps editors visible until the last overlay releases, then restores their original dismissal order', ({
  onTestFinished,
}) => {
  const host = popover('manual')
  onTestFinished(installOverlayHost(host))
  const editor = popover('')
  const menu = popover('auto')
  menu.showPopover()
  editor.showPopover({ source: menu })
  const query = document.querySelectorAll.bind(document)
  vi.spyOn(document, 'querySelectorAll').mockImplementation(selector =>
    query(selector === ':popover-open' ? '[popover]:not([hidden])' : selector),
  )
  const first = acquireOverlayLayer()
  const second = acquireOverlayLayer()
  first.release()
  for (const element of [editor, menu]) {
    expect(element.hidden).toBe(false)
    expect(element.popover).toBe('manual')
  }
  second.release()
  expect(editor.getAttribute('popover')).toBe('')
  expect(menu.popover).toBe('auto')
  expect(dismissPopover()).toBe(true)
  expect(editor.hidden).toBe(true)
  expect(menu.hidden).toBe(false)
})
