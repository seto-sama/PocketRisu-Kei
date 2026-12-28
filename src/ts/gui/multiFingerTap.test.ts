// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { tap, touch } from './__testTouch'
import { installMultiFingerTap } from './multiFingerTap'

const onTap = vi.fn(() => true)

beforeEach(() => {
  const controller = new AbortController()
  installMultiFingerTap(onTap, controller.signal)
  return () => {
    controller.abort()
    onTap.mockClear()
    vi.unstubAllGlobals()
  }
})

it('ignores single touches, moved taps, and partly cancelled taps', () => {
  tap(1)
  tap(2, document.body, points => touch('touchmove', [{ ...points[0], clientY: 140 }], points))
  tap(2, document.body, points => touch('touchcancel', [points[0]], [points[1]]))
  expect(onTap).not.toHaveBeenCalled()
})

it('tells a tap from a pinch on a zoomed page, where the page follows the fingers', () => {
  const viewport = { offsetLeft: 90, offsetTop: 90, scale: 5 }
  vi.stubGlobal('visualViewport', viewport)
  tap(2, document.body, points => touch('touchmove', points, points))
  expect(onTap).toHaveBeenCalledOnce()

  tap(2, document.body, points => {
    Object.assign(viewport, { offsetLeft: 60, offsetTop: 60, scale: 2 })
    touch('touchmove', points, points)
  })
  expect(onTap).toHaveBeenCalledOnce()
})
