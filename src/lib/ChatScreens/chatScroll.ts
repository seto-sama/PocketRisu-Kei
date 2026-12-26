import { createOccurrenceKey } from './streamingMarkdownBlocks'
import { trackExcerpt } from './excerptPosition'
import type { MessageExcerpt } from 'src/ts/storage/nodeStorage'
import { getPhysicalPixelQuantum } from 'src/ts/gui/physicalPixel'
import {
  BILINGUAL_LINE_SELECTOR,
  BILINGUAL_SOURCE_SELECTOR,
  BILINGUAL_STACK_SELECTOR,
  BLOCK_SELECTOR,
  isDialogue,
} from 'src/ts/translator/bilingual'

const BOTTOM_EPSILON = 1
const SCROLL_PHASE_EPSILON = 1 / 120
const MESSAGE_NAVIGATION_THRESHOLD = 30
const MESSAGE_SELECTOR = '.risu-chat'
const STICKY_FOOTER_SELECTOR = '.chat-toolbar-sticky-footer-layer'
const COMPOSER_SELECTOR = '[data-chat-composer]'
const LAYOUT_ELEMENT_SELECTOR = `.chat-message-container, ${MESSAGE_SELECTOR}`
const NATIVE_BOTTOM_ANCHOR_ATTRIBUTE = 'data-chat-scroll-anchor'
const SCROLL_PHASE_ATTRIBUTE = 'data-chat-scroll-phase'
const DIRECT_MANIPULATION_ATTRIBUTE = 'data-chat-direct-manipulation'
const HISTORY_READ_ATTRIBUTE = 'data-chat-history-read'
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
const UPWARD_SCROLL_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const TOUCH_INTENT_THRESHOLD = 4
const CHAT_NEAR_BOTTOM_THRESHOLD = 100
export const CHAT_HISTORY_LOAD_THRESHOLD = 100
type ChatScrollMode = 'bottom-follow' | 'history-read'

export function isChatNearBottom(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold = CHAT_NEAR_BOTTOM_THRESHOLD,
) {
  return scrollHeight - clientHeight - scrollTop <= threshold
}

function normalizeScrollPhaseHeight(height: number, devicePixelRatio: number) {
  const quantum = getPhysicalPixelQuantum(devicePixelRatio)
  const normalized = ((height % quantum) + quantum) % quantum
  return normalized > quantum - SCROLL_PHASE_EPSILON ? 0 : normalized
}
type ScrollElementOptions = {
  behavior: ScrollBehavior
  followLayout?: boolean
  excerpt?: MessageExcerpt
}
type PreserveElementOptions = { hold?: 'reader' | 'top'; followLayout?: boolean }
const NESTED_TEXT_SELECTOR = `${BLOCK_SELECTOR}, ${BILINGUAL_STACK_SELECTOR}`

interface LandmarkKey {
  id: string
  top: () => number | null
}
interface LandmarkUnit {
  nodes: Node[]
  keys: LandmarkKey[]
  // Absent on source text without a translation.
  ownTop?: LandmarkKey['top']
}
interface LayoutAnchor {
  element: HTMLElement | null
  fraction: number
  position: number
  navigation?: boolean
  excerptRect?: () => DOMRect | null
  landmarks?: { id: string; position: number }[]
}

function textNodesOf(nodes: Node[]) {
  return nodes.flatMap(root => {
    if (root instanceof Text) return [root]
    const texts: Text[] = []
    const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) texts.push(node)
    return texts
  })
}

function firstCharacterTop(texts: Text[]) {
  for (const node of texts) {
    const offset = node.data.search(/\S/)
    if (offset < 0) continue
    const range = node.ownerDocument.createRange()
    range.setStart(node, offset)
    range.setEnd(node, offset + 1)
    const { top, width, height } = range.getBoundingClientRect()
    if (width > 0 || height > 0) return top
  }
  return null
}

function nodesBox(nodes: Node[]) {
  if (nodes.length === 1 && nodes[0] instanceof Element) return nodes[0].getBoundingClientRect()
  const range = nodes[0].ownerDocument!.createRange()
  range.setStartBefore(nodes[0])
  range.setEndAfter(nodes.at(-1)!)
  return range.getBoundingClientRect()
}

const keyOf = (texts: Text[]) =>
  texts
    .map(node => node.data)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '')

function landmarkUnits(root: Element, key = createOccurrenceKey()): LandmarkUnit[] {
  const units: LandmarkUnit[] = []
  let sourceUnit: LandmarkUnit | null = null
  let run: Node[] = []
  const endRun = (dialogue = false) => {
    const nodes = run
    run = []
    const texts = textNodesOf(nodes)
    if (!texts.some(node => node.data.trim())) return
    const own: Text[] = []
    const glosses: Text[] = []
    for (const node of texts) {
      if (node.parentElement?.closest(BILINGUAL_SOURCE_SELECTOR)) glosses.push(node)
      else own.push(node)
    }
    const top = () => firstCharacterTop(own.length ? own : texts)
    const aliases = own.length && glosses.length ? [own, texts, glosses] : [texts]
    const keys = [...new Set(aliases.map(keyOf))].filter(Boolean).map(text => ({ id: key(text), top }))
    const ownTop = own.length > 0 ? top : undefined
    if (sourceUnit && !dialogue) {
      sourceUnit.nodes.push(...nodes)
      sourceUnit.keys.push(...keys)
      sourceUnit.ownTop = ownTop
    } else units.push({ nodes, keys, ownTop })
    sourceUnit = null
  }
  const children = root.matches(BILINGUAL_STACK_SELECTOR)
    ? [root.firstChild!, ...root.lastChild!.childNodes]
    : root.childNodes
  for (const node of children) {
    if (!(node instanceof Element)) run.push(node)
    else if (node.matches(BILINGUAL_LINE_SELECTOR)) {
      endRun()
      sourceUnit = { nodes: [node], keys: landmarkUnits(node, key).flatMap(unit => unit.keys) }
      units.push(sourceUnit)
    } else if (isDialogue(node)) {
      endRun()
      run = [node]
      endRun(true)
    } else if (node.localName === 'br') endRun()
    else if (node.matches(NESTED_TEXT_SELECTOR) || node.querySelector(NESTED_TEXT_SELECTOR)) {
      endRun()
      sourceUnit = null
      units.push(...landmarkUnits(node, key))
    } else run.push(node)
  }
  endRun()
  return units
}

function landmarksOf(message: HTMLElement) {
  const units = landmarkUnits(message.querySelector('.chattext') ?? message)
  // Display scripts can reword every line, so equal line counts pair in order.
  const lines = units.filter(unit => unit.ownTop)
  lines.forEach((unit, index) => unit.keys.push({ id: `#${index}/${lines.length}`, top: unit.ownTop! }))
  return units
}

export type ChatScrollController = {
  scrollToElement(element: HTMLElement, options: ScrollElementOptions): void
  scrollToEdge(edge: 'top' | 'bottom', behavior: ScrollBehavior): void
  navigateMessage(direction: 'prev' | 'next', behavior?: ScrollBehavior): void
  preserveElementPosition(element: HTMLElement, options?: PreserveElementOptions): () => void
  preserveViewportPosition(options?: Pick<PreserveElementOptions, 'followLayout'>): () => void
  preserveVisibleElement(element: HTMLElement, options?: Pick<PreserveElementOptions, 'followLayout'>): () => void
  destroy(): void
}
export interface ChatResponseSnapshot {
  roomKey: string
  messageKey: string | null
  messageCount: number
  isCharacterResponse: boolean
  hasContent: boolean
  isResponding: boolean
}

export function didNewResponseComplete(previous: ChatResponseSnapshot | null, current: ChatResponseSnapshot): boolean {
  if (
    !previous ||
    previous.roomKey !== current.roomKey ||
    !current.isCharacterResponse ||
    !current.messageKey ||
    !current.hasContent ||
    current.isResponding
  ) {
    return false
  }
  if (previous.messageKey === current.messageKey) return previous.isResponding
  return current.messageCount > previous.messageCount
}
type CompletedResponseAction = 'scroll' | 'notify' | 'none'

export function getCompletedResponseAction(options: {
  autoScroll: boolean
  alwaysScroll: boolean
  buttonEnabled: boolean
  nearBottom: boolean
}): CompletedResponseAction {
  if (options.nearBottom) return 'none'
  if (options.autoScroll && options.alwaysScroll) return 'scroll'
  if (options.buttonEnabled) return 'notify'
  return 'none'
}

export function createChatScrollController(container: HTMLElement): ChatScrollController {
  let destroyed = false
  let layoutFrame = 0
  let mode: ChatScrollMode = 'bottom-follow'
  let leavingBottom = false
  let pointerActive = false
  let touchActive = false
  let touchMoved = false
  let touchStartY: number | null = null
  let directManipulationStart: number | null = null
  let persistentAnchor: LayoutAnchor | null = null
  const layoutAnchors = new Map<symbol, LayoutAnchor>()
  const observedElements = new Set<Element>()
  let containerWidth = container.getBoundingClientRect().width
  const maxScrollTop = () => Math.max(0, container.scrollHeight - container.clientHeight)
  const setMode = (nextMode: ChatScrollMode) => {
    if (mode === nextMode) return
    mode = nextMode
    container.toggleAttribute(HISTORY_READ_ATTRIBUTE, nextMode === 'history-read')
  }
  const isAtBottom = () =>
    isChatNearBottom(container.scrollTop, container.scrollHeight, container.clientHeight, BOTTOM_EPSILON)
  const latestLayoutAnchor = () => [...layoutAnchors.values()].at(-1) ?? persistentAnchor
  const directChildWithAttribute = (attribute: string) =>
    Array.from(container.children).find(
      (element): element is HTMLElement => element instanceof HTMLElement && element.hasAttribute(attribute),
    )
  const nativeBottomAnchor = () => directChildWithAttribute(NATIVE_BOTTOM_ANCHOR_ATTRIBUTE)
  const scrollPhaseElement = () => directChildWithAttribute(SCROLL_PHASE_ATTRIBUTE)
  const followsNativeBottomAnchor = () =>
    mode === 'bottom-follow' && !latestLayoutAnchor() && Boolean(nativeBottomAnchor()) && isAtBottom()
  const alignScrollPhase = (targetTop?: number) => {
    const phaseElement = scrollPhaseElement()
    const bottomAnchor = nativeBottomAnchor()
    if (!phaseElement || !bottomAnchor) return false
    if (maxScrollTop() <= 0) {
      if (phaseElement.getBoundingClientRect().height > SCROLL_PHASE_EPSILON) {
        phaseElement.style.height = '0px'
        return true
      }
      return false
    }

    // Without alignment Firefox alternates between device pixel rows as content grows.
    const containerRect = container.getBoundingClientRect()
    const contentEdge =
      targetTop ?? bottomAnchor.getBoundingClientRect().bottom - containerRect.top + container.scrollTop
    const currentHeight = phaseElement.getBoundingClientRect().height
    const nextHeight = normalizeScrollPhaseHeight(currentHeight - contentEdge, globalThis.devicePixelRatio)
    if (Math.abs(nextHeight - currentHeight) <= SCROLL_PHASE_EPSILON) return false
    phaseElement.style.height = `${nextHeight}px`
    return true
  }
  const scrollToActualBottom = () => {
    // A zoomed Firefox can scroll further than the rounded scrollHeight - clientHeight.
    container.scrollTop = container.scrollHeight
  }
  const alignBottom = () => {
    alignScrollPhase()
    scrollToActualBottom()
  }
  const topOf = (overlay: Element | null) => overlay?.getBoundingClientRect().top ?? Infinity
  const readingBottom = (view: DOMRect) => {
    const composer = document.querySelector(COMPOSER_SELECTOR)
    return container.contains(composer) ? view.bottom : Math.min(view.bottom, topOf(composer))
  }
  const navigationTop = (anchor: LayoutAnchor) => {
    const top = () => {
      const match = anchor.excerptRect?.()
      if (!match) return container.scrollTop + anchor.element!.getBoundingClientRect().top - anchor.position
      const view = container.getBoundingClientRect()
      return container.scrollTop + (match.top + match.bottom - view.top - readingBottom(view)) / 2
    }
    const requested = top()
    if (requested > maxScrollTop()) {
      alignScrollPhase()
      return container.scrollHeight
    }
    return alignScrollPhase(requested) ? top() : requested
  }
  const alignLayoutAnchor = (anchor: LayoutAnchor) => {
    if (!anchor.element) {
      alignBottom()
      return
    }
    if (!anchor.element.isConnected || !container.contains(anchor.element)) return
    if (anchor.navigation) {
      const top = navigationTop(anchor)
      if (Math.abs(top - container.scrollTop) > SCROLL_PHASE_EPSILON) container.scrollTop = top
      return
    }
    const rect = anchor.element.getBoundingClientRect()
    let delta = rect.top + rect.height * anchor.fraction - anchor.position
    if (anchor.landmarks?.length) {
      const tops = new Map(landmarksOf(anchor.element).flatMap(({ keys }) => keys.map(key => [key.id, key.top])))
      for (const { id, position } of anchor.landmarks) {
        const top = tops.get(id)?.() ?? null
        if (top === null) continue
        delta = top - position
        break
      }
    }
    if (Math.abs(delta) > Number.EPSILON) container.scrollTop += delta
  }
  const holdsDuringTouch = () => !touchMoved && Boolean(latestLayoutAnchor())
  const preserveAfterLayout = () => {
    if (destroyed || pointerActive || (touchActive && !holdsDuringTouch())) return
    if (
      persistentAnchor?.element &&
      (!persistentAnchor.element.isConnected || !container.contains(persistentAnchor.element))
    ) {
      persistentAnchor = null
    }
    const anchor = latestLayoutAnchor()
    if (anchor) {
      alignLayoutAnchor(anchor)
      return
    }
    if (mode === 'bottom-follow') alignBottom()
  }
  const scheduleLayout = () => {
    if (destroyed) return
    cancelAnimationFrame(layoutFrame)
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0
      preserveAfterLayout()
    })
  }
  let resizeObserver: ResizeObserver | null = null
  const refreshResizeObservations = () => {
    if (!resizeObserver) return
    // The omitted wrappers resize when this controller pads their messages.
    const nextElements = new Set<Element>([
      container,
      ...Array.from(container.children).filter(
        element => !element.hasAttribute(SCROLL_PHASE_ATTRIBUTE) && !element.hasAttribute('data-chat-message-list'),
      ),
      ...container.querySelectorAll(MESSAGE_SELECTOR),
    ])
    for (const element of observedElements) {
      if (nextElements.has(element)) continue
      resizeObserver.unobserve(element)
      observedElements.delete(element)
    }
    for (const element of nextElements) {
      if (observedElements.has(element)) continue
      observedElements.add(element)
      resizeObserver.observe(element)
    }
  }
  const clearAnchors = () => {
    persistentAnchor = null
    layoutAnchors.clear()
  }
  const handleWheel = (event: WheelEvent) => {
    clearAnchors()
    if (event.deltaY < 0) {
      leavingBottom = true
      setMode('history-read')
    } else if (event.deltaY > 0) leavingBottom = false
  }
  const handleKeydown = (event: KeyboardEvent) => {
    const target = event.target
    const typing =
      target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    if (typing || !SCROLL_KEYS.has(event.key)) return
    if (target instanceof Element && target !== document.body && !container.contains(target)) return
    clearAnchors()
    if (UPWARD_SCROLL_KEYS.has(event.key) || (event.key === ' ' && event.shiftKey)) {
      leavingBottom = true
      setMode('history-read')
    }
  }
  const handleScroll = () => {
    if (layoutAnchors.size > 0 || persistentAnchor) return
    const atBottom = isAtBottom()
    // Firefox can deliver wheel before it updates scrollTop.
    if (leavingBottom && atBottom) {
      setMode('history-read')
      return
    }
    if (atBottom) {
      setMode('bottom-follow')
      leavingBottom = false
      return
    }
    const directManipulationMoved =
      (pointerActive || touchActive) &&
      directManipulationStart !== null &&
      Math.abs(container.scrollTop - directManipulationStart) > BOTTOM_EPSILON
    if (leavingBottom || directManipulationMoved) {
      setMode('history-read')
      leavingBottom = false
      return
    }
    // Layout alone can briefly open a bottom gap.
    if (mode === 'bottom-follow') scheduleLayout()
  }
  const startDirectManipulation = () => {
    directManipulationStart ??= container.scrollTop
    container.setAttribute(DIRECT_MANIPULATION_ATTRIBUTE, '')
  }
  const finishDirectManipulation = () => {
    if (pointerActive || touchActive) return
    container.removeAttribute(DIRECT_MANIPULATION_ATTRIBUTE)
    directManipulationStart = null
    scheduleLayout()
  }
  const startPointer = (event: PointerEvent) => {
    if (event.button === 2 || event.pointerType === 'touch') return
    clearAnchors()
    startDirectManipulation()
    pointerActive = true
  }
  const endPointer = () => {
    pointerActive = false
    finishDirectManipulation()
  }
  const startTouch = (event: TouchEvent) => {
    startDirectManipulation()
    touchActive = true
    touchMoved = false
    touchStartY = event.touches?.[0]?.clientY ?? null
  }
  const moveTouch = (event: TouchEvent) => {
    const currentY = event.touches?.[0]?.clientY
    if (!touchActive || touchStartY === null || currentY === undefined) return
    if (!touchMoved && Math.abs(currentY - touchStartY) > TOUCH_INTENT_THRESHOLD) {
      touchMoved = true
      clearAnchors()
    }
    if (currentY - touchStartY <= TOUCH_INTENT_THRESHOLD) return
    // Safari can defer scroll until after touchend.
    leavingBottom = true
    setMode('history-read')
  }
  const endTouch = () => {
    touchActive = false
    touchMoved = false
    touchStartY = null
    finishDirectManipulation()
  }
  const scrollToElement = (element: HTMLElement, options: ScrollElementOptions) => {
    if (destroyed || !container.contains(element)) return
    clearAnchors()
    const containerRect = container.getBoundingClientRect()
    leavingBottom = false
    setMode('history-read')
    if (options.followLayout) {
      persistentAnchor = {
        element,
        fraction: 0,
        position: containerRect.top,
        navigation: true,
        excerptRect: options.excerpt && trackExcerpt(element, options.excerpt),
      }
    }
    container.scrollTo({
      top: persistentAnchor
        ? navigationTop(persistentAnchor)
        : container.scrollTop + element.getBoundingClientRect().top - containerRect.top,
      behavior: options.behavior,
    })
    if (persistentAnchor) scheduleLayout()
  }
  const scrollToEdge = (edge: 'top' | 'bottom', behavior: ScrollBehavior) => {
    if (destroyed) return
    clearAnchors()
    leavingBottom = false
    setMode(edge === 'bottom' && behavior === 'instant' ? 'bottom-follow' : 'history-read')
    container.scrollTo({
      top: edge === 'bottom' ? maxScrollTop() : 0,
      behavior,
    })
  }
  const getLoadedMessages = () =>
    Array.from(container.querySelectorAll<HTMLElement>('[data-chat-index]'))
      .map(element => ({
        element,
        index: Number.parseInt(element.getAttribute('data-chat-index') ?? '', 10),
      }))
      .filter(message => Number.isFinite(message.index))
      .sort((a, b) => a.index - b.index)
  const navigateMessage = (direction: 'prev' | 'next', behavior: ScrollBehavior = 'smooth') => {
    if (destroyed) return
    const messages = getLoadedMessages()
    if (messages.length === 0) return
    const containerRect = container.getBoundingClientRect()
    let currentPosition = messages.findIndex(
      message => message.element.getBoundingClientRect().bottom > containerRect.top + MESSAGE_NAVIGATION_THRESHOLD,
    )
    if (currentPosition < 0) currentPosition = messages.length - 1
    if (direction === 'next') {
      const next = messages[currentPosition + 1]
      if (next) scrollToElement(next.element, { behavior })
      else scrollToEdge('bottom', behavior)
      return
    }
    const current = messages[currentPosition]
    const currentTop = current.element.getBoundingClientRect().top
    const target =
      currentTop < containerRect.top - MESSAGE_NAVIGATION_THRESHOLD ? current : messages[currentPosition - 1]
    if (target) scrollToElement(target.element, { behavior })
  }
  const readingLandmarks = (element: HTMLElement, viewTop: number, viewBottom: number) =>
    landmarksOf(element)
      .map(({ nodes, keys }) => {
        const rect = nodesBox(nodes)
        return { keys, shown: Math.min(rect.bottom, viewBottom) - Math.max(rect.top, viewTop) }
      })
      .filter(({ shown }) => shown > 0)
      .sort((a, b) => b.shown - a.shown)
      .flatMap(({ keys }) =>
        keys
          .flatMap(({ id, top }) => {
            const position = top()
            return position === null ? [] : [{ id, position }]
          })
          .sort(
            (a, b) =>
              Number(a.id.startsWith('#')) - Number(b.id.startsWith('#')) ||
              Number(b.position <= viewTop) - Number(a.position <= viewTop) ||
              Math.abs(a.position - viewTop) - Math.abs(b.position - viewTop),
          ),
      )
  const preserveElementPosition = (element: HTMLElement, options: PreserveElementOptions = {}) => {
    if (destroyed || pointerActive || touchMoved || !container.contains(element)) return () => {}
    const { hold = 'reader', followLayout = false } = options
    const token = Symbol('chat-layout-anchor')
    const atBottom = isAtBottom()
    const elementRect = element.getBoundingClientRect()
    const view = container.getBoundingClientRect()
    const viewBottom = readingBottom(view)
    const spansView = hold === 'reader' && elementRect.top < view.top && elementRect.bottom > viewBottom
    const fraction = spansView
      ? ((view.top + viewBottom) / 2 - elementRect.top) / elementRect.height
      : hold === 'top' || elementRect.top >= view.top
        ? 0
        : 1
    const anchor: LayoutAnchor = atBottom
      ? { element: null, fraction: 1, position: 0 }
      : {
          element,
          fraction,
          position: elementRect.top + elementRect.height * fraction,
          landmarks: spansView
            ? readingLandmarks(
                element,
                view.top,
                Math.min(viewBottom, topOf(element.querySelector(STICKY_FOOTER_SELECTOR))),
              )
            : [],
        }
    layoutAnchors.set(token, anchor)
    setMode(atBottom ? 'bottom-follow' : 'history-read')
    return () => {
      if (destroyed || !layoutAnchors.delete(token)) return
      alignLayoutAnchor(anchor)
      if (followLayout && anchor.element) persistentAnchor = anchor
      scheduleLayout()
    }
  }
  const preserveViewportPosition = (options: Pick<PreserveElementOptions, 'followLayout'> = {}) => {
    const containerRect = container.getBoundingClientRect()
    const visibleElement = Array.from(container.querySelectorAll<HTMLElement>(LAYOUT_ELEMENT_SELECTOR)).find(
      element => {
        const rect = element.getBoundingClientRect()
        return rect.bottom > containerRect.top && rect.top < containerRect.bottom
      },
    )
    return visibleElement
      ? preserveElementPosition(visibleElement, {
          hold: 'top',
          followLayout: options.followLayout,
        })
      : () => {}
  }
  const preserveVisibleElement = (element: HTMLElement, options?: Pick<PreserveElementOptions, 'followLayout'>) => {
    if (destroyed || mode === 'bottom-follow' || persistentAnchor?.navigation || !container.contains(element)) {
      return () => {}
    }
    const rect = element.getBoundingClientRect()
    const containerRect = container.getBoundingClientRect()
    if (rect.bottom <= containerRect.top || rect.top >= containerRect.bottom) return () => {}
    return preserveElementPosition(element, options)
  }
  const handleObservedLayout = (entries?: ResizeObserverEntry[]) => {
    if (destroyed) return
    // Whole-pixel heights keep later messages on the same device rows.
    for (const { target, contentRect } of entries ?? []) {
      if (target instanceof HTMLElement && target.matches(MESSAGE_SELECTOR)) {
        const padding = normalizeScrollPhaseHeight(-contentRect.height, globalThis.devicePixelRatio)
        target.style.paddingBottom = padding > SCROLL_PHASE_EPSILON ? `${padding}px` : ''
      }
    }
    // Mobile browser chrome can resize the viewport mid-gesture.
    if (pointerActive || (touchActive && !holdsDuringTouch())) return
    const viewport = entries?.find(entry => entry.target === container)
    if (viewport) {
      const width = viewport.borderBoxSize[0]?.inlineSize ?? viewport.contentRect.width
      const changed = width !== containerWidth
      containerWidth = width
      if (changed) {
        scheduleLayout()
        return
      }
    }
    if (followsNativeBottomAnchor()) {
      if (alignScrollPhase()) scrollToActualBottom()
      return
    }
    // ResizeObserver runs after animation frames, so waiting for one would paint the jump.
    if (latestLayoutAnchor()?.element || (entries && mode === 'bottom-follow')) {
      cancelAnimationFrame(layoutFrame)
      layoutFrame = 0
      preserveAfterLayout()
      return
    }
    scheduleLayout()
  }
  resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(handleObservedLayout)
  const mutationObserver =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          refreshResizeObservations()
          handleObservedLayout()
        })
  refreshResizeObservations()
  mutationObserver?.observe(container, { childList: true, subtree: true })
  container.addEventListener('wheel', handleWheel, { passive: true })
  window.addEventListener('keydown', handleKeydown, { passive: true })
  container.addEventListener('scroll', handleScroll, { passive: true })
  container.addEventListener('pointerdown', startPointer, { passive: true })
  container.addEventListener('touchstart', startTouch, { passive: true })
  container.addEventListener('touchmove', moveTouch, { passive: true })
  window.addEventListener('pointerup', endPointer, { passive: true })
  window.addEventListener('pointercancel', endPointer, { passive: true })
  window.addEventListener('touchend', endTouch, { passive: true })
  window.addEventListener('touchcancel', endTouch, { passive: true })
  scheduleLayout()
  return {
    scrollToElement,
    scrollToEdge,
    navigateMessage,
    preserveElementPosition,
    preserveViewportPosition,
    preserveVisibleElement,
    destroy() {
      if (destroyed) return
      destroyed = true
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      observedElements.clear()
      layoutAnchors.clear()
      directManipulationStart = null
      touchStartY = null
      persistentAnchor = null
      container.removeAttribute(DIRECT_MANIPULATION_ATTRIBUTE)
      container.removeAttribute(HISTORY_READ_ATTRIBUTE)
      cancelAnimationFrame(layoutFrame)
      container.removeEventListener('wheel', handleWheel)
      window.removeEventListener('keydown', handleKeydown)
      container.removeEventListener('scroll', handleScroll)
      container.removeEventListener('pointerdown', startPointer)
      container.removeEventListener('touchstart', startTouch)
      container.removeEventListener('touchmove', moveTouch)
      window.removeEventListener('pointerup', endPointer)
      window.removeEventListener('pointercancel', endPointer)
      window.removeEventListener('touchend', endTouch)
      window.removeEventListener('touchcancel', endTouch)
    },
  }
}
