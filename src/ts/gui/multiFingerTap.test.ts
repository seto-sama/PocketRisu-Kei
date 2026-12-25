// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installMultiFingerTap } from './multiFingerTap'

const points = [
  { identifier: 0, clientX: 100, clientY: 100 },
  { identifier: 1, clientX: 140, clientY: 100 },
]
const onTap = vi.fn(() => true)
let uninstall: () => void

function touch(type: string, changedTouches: typeof points, touches: typeof points) {
  document.body.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { changedTouches, touches }))
}

function twoFingers(during?: () => void) {
  touch('touchstart', points, points)
  during?.()
  touch('touchend', points, [])
}

beforeEach(() => {
  uninstall = installMultiFingerTap(onTap)
})

afterEach(() => {
  uninstall()
  onTap.mockClear()
  vi.unstubAllGlobals()
})

it('ignores single touches, moved taps, and partly cancelled taps', () => {
  touch('touchstart', [points[0]], [points[0]])
  touch('touchend', [points[0]], [])
  twoFingers(() => touch('touchmove', [{ ...points[0], clientY: 140 }], points))
  twoFingers(() => touch('touchcancel', [points[0]], [points[1]]))
  expect(onTap).not.toHaveBeenCalled()
})

it('tells a tap from a pinch on a zoomed page, where the page follows the fingers', () => {
  const viewport = { offsetLeft: 90, offsetTop: 90, scale: 5 }
  vi.stubGlobal('visualViewport', viewport)
  twoFingers(() => touch('touchmove', points, points))
  expect(onTap).toHaveBeenCalledOnce()

  twoFingers(() => {
    Object.assign(viewport, { offsetLeft: 60, offsetTop: 60, scale: 2 })
    touch('touchmove', points, points)
  })
  expect(onTap).toHaveBeenCalledOnce()
})
