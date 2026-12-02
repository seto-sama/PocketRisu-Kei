import { createContext } from 'svelte'
import type { Attachment } from 'svelte/attachments'

export type OverlayLayerGetter = () => number | undefined

export const [getOverlayLayer, setOverlayLayer, hasOverlayLayer] = createContext<OverlayLayerGetter>()
// Leaves ample room above static application chrome and common local z-indexes.
export const overlayLayerMinimum = 1000

const activeLayers = new Map<symbol, number>()

export function isTopOverlayLayer(zIndex: number | undefined) {
    if (zIndex === undefined) return false
    return zIndex === Math.max(0, ...activeLayers.values())
}

export type OverlayLayerLease = {
    zIndex: number
    release: () => void
}

// Releasing leases keeps layer values from growing indefinitely.
export function acquireOverlayLayer(options: {
    minimum?: number
    parent?: number
} = {}): OverlayLayerLease {
    const id = Symbol('risu-overlay')
    const highestActive = Math.max(0, ...activeLayers.values())
    const zIndex = Math.max(
        options.minimum ?? overlayLayerMinimum,
        highestActive + 1,
        (options.parent ?? 0) + 1,
    )
    activeLayers.set(id, zIndex)

    return {
        zIndex,
        release() {
            activeLayers.delete(id)
        },
    }
}

export const overlayLayer: Attachment<HTMLElement> = (node) => {
    const lease = acquireOverlayLayer()
    node.style.setProperty('--risu-overlay-z', lease.zIndex.toString())
    node.dataset.risuOverlayLayer = lease.zIndex.toString()
    return lease.release
}
