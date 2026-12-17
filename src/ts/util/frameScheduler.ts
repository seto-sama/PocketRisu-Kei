export function createFrameScheduler(callback: () => void) {
  let frame: number | null = null
  return {
    schedule() {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        callback()
      })
    },
    cancel() {
      if (frame === null) return
      cancelAnimationFrame(frame)
      frame = null
    },
  }
}
