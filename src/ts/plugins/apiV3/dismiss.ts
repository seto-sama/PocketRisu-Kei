import { requestDialogCloseAction } from '../../gui/escapeKey'

export const pluginFrames = new WeakMap<HTMLIFrameElement, MessagePort>()
export const pluginElements = new WeakSet<HTMLElement>()

export function dismissPluginOverlay(): boolean {
  const widgets: { element: HTMLElement; layer: number }[] = []
  for (const child of Array.from(document.body.children).reverse()) {
    if (child instanceof HTMLIFrameElement) {
      const port = pluginFrames.get(child)
      if (!port || child.style.display === 'none') continue
      port.postMessage('escape')
      return true
    }
    if (!(child instanceof HTMLElement) || !pluginElements.has(child)) continue
    const style = getComputedStyle(child)
    if (style.position === 'fixed') widgets.push({ element: child, layer: Number(style.zIndex) || 0 })
  }
  widgets.sort((a, b) => b.layer - a.layer)
  return widgets.some(({ element }) => requestDialogCloseAction(element, 'widget'))
}
