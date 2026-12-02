import {
    acquireOverlayLayer,
    getOverlayLayer,
    hasOverlayLayer,
    overlayLayerMinimum,
    setOverlayLayer,
} from './overlayStack'

export function provideOverlayLayer(isActive: () => boolean = () => true) {
    const parentLayer = hasOverlayLayer() ? getOverlayLayer() : undefined
    let allocatedZIndex = $state<number>()

    setOverlayLayer(() => allocatedZIndex ?? parentLayer?.())

    $effect(() => {
        if (!isActive()) return

        const lease = acquireOverlayLayer({ parent: parentLayer?.() })
        allocatedZIndex = lease.zIndex

        return () => {
            allocatedZIndex = undefined
            lease.release()
        }
    })

    return {
        get zIndex() {
            return allocatedZIndex ?? overlayLayerMinimum
        },
        get allocatedZIndex() {
            return allocatedZIndex
        },
    }
}
