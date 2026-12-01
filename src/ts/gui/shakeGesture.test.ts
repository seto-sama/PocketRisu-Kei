// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installShakeGesture } from './shakeGesture'

let now = 0
vi.spyOn(performance, 'now').mockImplementation(() => now)

function sample(x: number, elapsed = 50) {
    now += elapsed
    const event = new Event('devicemotion')
    Object.defineProperty(event, 'accelerationIncludingGravity', { value: { x, y: 0, z: 9.8 } })
    window.dispatchEvent(event)
}

let uninstall: (() => void) | undefined
afterEach(() => uninstall?.())

describe('installShakeGesture', () => {
    it('fires once for a shake and ignores a single bump', () => {
        const onShake = vi.fn()
        uninstall = installShakeGesture(onShake)

        sample(0)
        sample(25)
        sample(0, 2000)
        expect(onShake).not.toHaveBeenCalled()

        for (const x of [25, -5, 25, -5, 25, -5]) sample(x)
        expect(onShake).toHaveBeenCalledTimes(1)
    })
})
