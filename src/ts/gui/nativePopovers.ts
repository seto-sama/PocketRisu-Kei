// Popover targets can precede their openers in the document.
const opened = new WeakMap<HTMLElement, { order: number; source?: HTMLElement }>()
let order = 0
let raiseHost: () => void

export function installOverlayHost(host: HTMLElement) {
  if (!host.showPopover) return
  // Browser top-layer entries outrank every z-index. Keep the app's entire
  // overlay stack together above popovers opened by chat markup.
  let frame: number
  raiseHost = () => {
    cancelAnimationFrame(frame)
    const focus = document.activeElement
    host.hidePopover()
    host.showPopover()
    if (focus instanceof HTMLElement && host.contains(focus)) focus.focus({ preventScroll: true })
  }
  host.showPopover()
  function track(event: ToggleEvent) {
    const target = event.target
    if (!(target instanceof HTMLElement) || target === host || !target.popover || event.newState !== 'open') return
    opened.set(target, { order: ++order, source: event.source instanceof HTMLElement ? event.source : undefined })
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(raiseHost)
  }
  document.addEventListener('beforetoggle', track, true)
  return () => {
    cancelAnimationFrame(frame)
    document.removeEventListener('beforetoggle', track, true)
    order = 0
    raiseHost = undefined
  }
}

function openPopovers() {
  if (!order) return []
  return Array.from(document.querySelectorAll<HTMLElement>(':popover-open'))
    .filter(element => opened.has(element))
    .sort((a, b) => opened.get(a).order - opened.get(b).order)
}

export function dismissPopover(): boolean {
  const top = openPopovers().at(-1)
  top?.hidePopover()
  return !!top
}

// Switching modes closes the popover. Reopen the same nodes in their original
// order so a click in the app overlay cannot light-dismiss the editor below.
export function keepPopoversOpen() {
  const stack = openPopovers()
  if (!stack.some(element => element.popover !== 'manual')) return
  const modes = stack.map(element => element.getAttribute('popover'))
  function switchMode(restore: boolean) {
    const focus = document.activeElement
    const reopen = suspendPopovers(stack.filter(element => element.matches(':popover-open')))
    stack.forEach((element, i) => element.setAttribute('popover', restore ? modes[i] : 'manual'))
    reopen?.()
    if (focus instanceof HTMLElement && focus !== document.activeElement) focus.focus({ preventScroll: true })
  }
  switchMode(false)
  return () => switchMode(true)
}

export function suspendPopovers(stack = openPopovers()) {
  if (!stack.length) return
  for (const element of stack.toReversed()) element.hidePopover()
  return () => {
    for (const element of stack) {
      if (element.isConnected && element.popover) element.showPopover({ source: opened.get(element).source })
    }
    raiseHost?.()
  }
}
