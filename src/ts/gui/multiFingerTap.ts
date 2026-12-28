interface TapGesture {
  startedAt: number
  maxTouches: number
  cancelled: boolean
  origins: Map<number, { x: number; y: number }>
  target: EventTarget | null
}

// Serialized into the plugin iframe, so keep runtime dependencies local.
export function installMultiFingerTap(
  onTap: (fingers: number, target: EventTarget | null) => boolean,
  signal?: AbortSignal,
) {
  const TAP_MAX_MS = 500
  const TAP_SLOP_PX = 12

  // The page follows a pinch, so client coordinates barely change.
  function screenPoint(touch: Touch) {
    const { offsetLeft, offsetTop, scale } = window.visualViewport ?? { offsetLeft: 0, offsetTop: 0, scale: 1 }
    return { x: (touch.clientX - offsetLeft) * scale, y: (touch.clientY - offsetTop) * scale }
  }

  let gesture: TapGesture | null = null
  const start = (event: TouchEvent) => {
    if (!event.isTrusted) return
    gesture ??= {
      startedAt: performance.now(),
      maxTouches: 0,
      cancelled: false,
      origins: new Map(),
      target: event.target,
    }
    for (const touch of Array.from(event.changedTouches)) {
      gesture.origins.set(touch.identifier, screenPoint(touch))
    }
    gesture.maxTouches = Math.max(gesture.maxTouches, event.touches.length)
  }
  const move = (event: TouchEvent) => {
    if (!gesture || gesture.cancelled) return
    for (const touch of Array.from(event.changedTouches)) {
      const origin = gesture.origins.get(touch.identifier)
      const point = screenPoint(touch)
      if (origin && Math.hypot(point.x - origin.x, point.y - origin.y) > TAP_SLOP_PX) gesture.cancelled = true
    }
  }
  const end = (event: TouchEvent) => {
    if (!gesture) return
    // A partial cancel invalidates the whole gesture until the last finger lifts.
    if (event.type === 'touchcancel') gesture.cancelled = true
    if (event.touches.length > 0) return
    const tap = gesture
    gesture = null
    if (tap.cancelled || tap.maxTouches < 2) return
    if (performance.now() - tap.startedAt > TAP_MAX_MS) return
    // Suppress the synthetic click to keep focus and the mobile keyboard.
    if (onTap(tap.maxTouches, tap.target)) event.preventDefault()
  }
  document.addEventListener('touchstart', start, { passive: true, signal })
  document.addEventListener('touchmove', move, { passive: true, signal })
  document.addEventListener('touchend', end, { signal })
  document.addEventListener('touchcancel', end, { signal })
}
