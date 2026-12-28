import { createContext } from 'svelte'
import { keepPopoversOpen } from './nativePopovers'

export type OverlayLayerGetter = () => number | undefined
export const [getOverlayLayer, setOverlayLayer, hasOverlayLayer] = createContext<OverlayLayerGetter>()
// Leave room for widgets that plugins mount directly on document.body.
export const overlayLayerMinimum = 1_000_000
export const toastLayer = 999_999_999 // Sonner default

const activeLayers = new Set<number>()
let restorePopovers: (() => void) | undefined
const topLayer = () => Math.max(0, ...activeLayers)

export function isTopOverlayLayer(zIndex: number | undefined) {
  return zIndex === topLayer()
}

export function acquireOverlayLayer(parent = 0) {
  const zIndex = Math.max(overlayLayerMinimum, topLayer() + 1, parent + 1)
  activeLayers.add(zIndex)
  restorePopovers ??= keepPopoversOpen()
  return {
    zIndex,
    release() {
      activeLayers.delete(zIndex)
      if (activeLayers.size) return
      restorePopovers?.()
      restorePopovers = undefined
    },
  }
}
