const JOLT_THRESHOLD = 20
const JOLTS_PER_SHAKE = 3
const SHAKE_WINDOW_MS = 1000
const SHAKE_COOLDOWN_MS = 1500

type MotionPermissionRequest = () => Promise<'granted' | 'denied'>

function motionPermissionRequest(): MotionPermissionRequest | undefined {
    if (typeof DeviceMotionEvent === 'undefined') return undefined
    const request = (DeviceMotionEvent as unknown as { requestPermission?: MotionPermissionRequest }).requestPermission
    return typeof request === 'function' ? request : undefined
}

export function needsMotionPermission(): boolean {
    return !!motionPermissionRequest()
}

export async function requestMotionPermission(): Promise<boolean> {
    const request = motionPermissionRequest()
    if (!request) return true
    try {
        return (await request.call(DeviceMotionEvent)) === 'granted'
    } catch {
        return false
    }
}

// Multiple jolts exclude walking and setting the phone down; cooldown prevents duplicate shakes.
export function installShakeGesture(onShake: () => void): () => void {
    let previous: { x: number; y: number; z: number } | null = null
    let jolts: number[] = []
    let cooldownUntil = 0

    const motion = (event: DeviceMotionEvent) => {
        const { x, y, z } = event.accelerationIncludingGravity ?? {}
        if (x == null || y == null || z == null) return
        const now = performance.now()
        const last = previous
        previous = { x, y, z }
        if (!last || now < cooldownUntil) return
        if (Math.abs(x - last.x) + Math.abs(y - last.y) + Math.abs(z - last.z) < JOLT_THRESHOLD) return
        jolts = jolts.filter(time => now - time < SHAKE_WINDOW_MS)
        jolts.push(now)
        if (jolts.length < JOLTS_PER_SHAKE) return
        jolts = []
        cooldownUntil = now + SHAKE_COOLDOWN_MS
        onShake()
    }

    window.addEventListener('devicemotion', motion)
    return () => window.removeEventListener('devicemotion', motion)
}
