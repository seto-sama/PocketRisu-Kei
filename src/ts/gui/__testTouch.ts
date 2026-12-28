type Point = { identifier: number; clientX: number; clientY: number }

export function touch(type: string, changedTouches: Point[], touches: Point[], target = document.body) {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { changedTouches, touches })
  Object.defineProperty(event, 'isTrusted', { value: true })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

export function tap(count: number, target = document.body, during?: (points: Point[]) => void) {
  const points = Array.from({ length: count }, (_, identifier) => ({
    identifier,
    clientX: 40 * identifier,
    clientY: 60,
  }))
  touch('touchstart', points, points, target)
  during?.(points)
  return touch('touchend', points, [], target)
}
