// Native anchoring follows streaming layout in the same paint; JS handles navigation and transitions.

import { getPhysicalPixelQuantum } from 'src/ts/gui/physicalPixel'

const BOTTOM_EPSILON = 1
const SCROLL_PHASE_EPSILON = 1 / 120
const MESSAGE_NAVIGATION_THRESHOLD = 30
const LAYOUT_ELEMENT_SELECTOR = '.chat-message-container, .risu-chat'
const NATIVE_BOTTOM_ANCHOR_ATTRIBUTE = 'data-chat-scroll-anchor'
const SCROLL_PHASE_ATTRIBUTE = 'data-chat-scroll-phase'
const DIRECT_MANIPULATION_ATTRIBUTE = 'data-chat-direct-manipulation'
const HISTORY_READ_ATTRIBUTE = 'data-chat-history-read'
const TOUCH_INTENT_THRESHOLD = 4
const CHAT_NEAR_BOTTOM_THRESHOLD = 100
export const CHAT_HISTORY_LOAD_THRESHOLD = 100

type ChatScrollMode = 'bottom-follow' | 'history-read'

function getScrollDistanceFromBottom(
    scrollTop: number,
    scrollHeight: number,
    clientHeight: number,
) {
    return Math.max(0, scrollHeight - clientHeight - scrollTop)
}

function isChatScrolledToBottom(
    scrollTop: number,
    scrollHeight: number,
    clientHeight: number,
    epsilon = BOTTOM_EPSILON,
) {
    return getScrollDistanceFromBottom(scrollTop, scrollHeight, clientHeight)
        <= Math.max(0, epsilon)
}

export function isChatNearBottom(
    scrollTop: number,
    scrollHeight: number,
    clientHeight: number,
    threshold = CHAT_NEAR_BOTTOM_THRESHOLD,
) {
    return getScrollDistanceFromBottom(scrollTop, scrollHeight, clientHeight)
        <= Math.max(0, threshold)
}

function normalizeScrollPhaseHeight(height: number, devicePixelRatio: number) {
    const quantum = getPhysicalPixelQuantum(devicePixelRatio)
    const normalized = ((height % quantum) + quantum) % quantum
    return normalized > quantum - SCROLL_PHASE_EPSILON ? 0 : normalized
}

type ScrollElementOptions = {
    block: 'start' | 'end'
    behavior: ScrollBehavior
    followLayout?: boolean
}

type PreserveElementOptions = {
    edge?: 'top' | 'bottom' | 'viewport-bottom'
    followLayout?: boolean
}

type LayoutAnchor = {
    element: HTMLElement | null
    fraction: number
    position: number
}

export type ChatScrollController = {
    scrollToElement(element: HTMLElement, options: ScrollElementOptions): void
    scrollToEdge(edge: 'top' | 'bottom', behavior: ScrollBehavior): void
    navigateMessage(direction: 'prev' | 'next', behavior?: ScrollBehavior): void
    preserveElementPosition(
        element: HTMLElement,
        options?: PreserveElementOptions,
    ): () => void
    preserveViewportPosition(options?: Pick<PreserveElementOptions, 'followLayout'>): () => void
    preserveReaderBelow(element: HTMLElement): () => void
    preserveVisibleElement(element: HTMLElement): () => void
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

export function didNewResponseComplete(
    previous: ChatResponseSnapshot | null,
    current: ChatResponseSnapshot,
): boolean {
    if (!previous
        || previous.roomKey !== current.roomKey
        || !current.isCharacterResponse
        || !current.messageKey
        || !current.hasContent
        || current.isResponding) {
        return false
    }

    if (previous.messageKey === current.messageKey) {
        return previous.isResponding
    }

    return current.messageCount > previous.messageCount
}

export type CompletedResponseAction = 'scroll' | 'notify' | 'none'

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

export function createChatScrollController(
    container: HTMLElement,
): ChatScrollController {
    let destroyed = false
    let layoutFrame = 0
    let mode: ChatScrollMode = 'bottom-follow'
    let leavingBottom = false
    let pointerActive = false
    let touchActive = false
    let touchStartY: number | null = null
    let directManipulationStart: number | null = null
    let navigationAnchor: LayoutAnchor | null = null
    const layoutAnchors = new Map<symbol, LayoutAnchor>()
    const observedElements = new Set<Element>()
    const observedInlineSizes = new WeakMap<Element, number>()

    const maxScrollTop = () => Math.max(0, container.scrollHeight - container.clientHeight)
    const setMode = (nextMode: ChatScrollMode) => {
        if (mode === nextMode) return
        mode = nextMode
        container.toggleAttribute(HISTORY_READ_ATTRIBUTE, nextMode === 'history-read')
    }
    const isAtBottom = () => isChatScrolledToBottom(
        container.scrollTop,
        container.scrollHeight,
        container.clientHeight,
    )

    const latestLayoutAnchor = () => {
        const anchors = [...layoutAnchors.values()]
        return anchors.at(-1) ?? navigationAnchor
    }

    const directChildWithAttribute = (attribute: string) => Array.from(container.children)
        .find((element): element is HTMLElement => element instanceof HTMLElement
            && element.hasAttribute(attribute))

    const nativeBottomAnchor = () => directChildWithAttribute(NATIVE_BOTTOM_ANCHOR_ATTRIBUTE)
    const scrollPhaseElement = () => directChildWithAttribute(SCROLL_PHASE_ATTRIBUTE)

    const followsNativeBottomAnchor = () => mode === 'bottom-follow'
        && !latestLayoutAnchor()
        && Boolean(nativeBottomAnchor())
        && isAtBottom()

    const alignBottomPhase = () => {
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

        // Firefox rasterizes at the content's physical pixel phase; align it to avoid alternating device rows.
        const containerRect = container.getBoundingClientRect()
        const contentBottom = bottomAnchor.getBoundingClientRect().bottom
            - containerRect.top
            + container.scrollTop
        const currentHeight = phaseElement.getBoundingClientRect().height
        const nextHeight = normalizeScrollPhaseHeight(
            currentHeight - contentBottom,
            globalThis.devicePixelRatio,
        )
        if (Math.abs(nextHeight - currentHeight) <= SCROLL_PHASE_EPSILON) return false
        phaseElement.style.height = `${nextHeight}px`
        return true
    }

    const scrollToActualBottom = () => {
        // Firefox's zoomed maximum can be fractional despite integer scrollHeight/clientHeight; overshoot to clamp.
        container.scrollTop = container.scrollHeight
    }

    const alignBottom = () => {
        alignBottomPhase()
        scrollToActualBottom()
    }

    const alignLayoutAnchor = (anchor: LayoutAnchor) => {
        if (!anchor.element) {
            alignBottom()
            return
        }
        if (!anchor.element.isConnected || !container.contains(anchor.element)) return
        const rect = anchor.element.getBoundingClientRect()
        const currentPosition = rect.top + rect.height * anchor.fraction
        const delta = currentPosition - anchor.position
        if (Math.abs(delta) > Number.EPSILON) container.scrollTop += delta
    }

    const preserveAfterLayout = () => {
        if (destroyed || pointerActive || touchActive) return
        if (navigationAnchor?.element
            && (!navigationAnchor.element.isConnected
                || !container.contains(navigationAnchor.element))) {
            navigationAnchor = null
        }
        const anchor = latestLayoutAnchor()
        if (anchor) {
            alignLayoutAnchor(anchor)
            return
        }
        if (mode === 'bottom-follow') {
            alignBottom()
        }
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
        const nextElements = new Set<Element>([
            container,
            ...Array.from(container.children)
                .filter(element => !element.hasAttribute(SCROLL_PHASE_ATTRIBUTE)),
            ...container.querySelectorAll(LAYOUT_ELEMENT_SELECTOR),
        ])
        for (const element of observedElements) {
            if (nextElements.has(element)) continue
            resizeObserver.unobserve(element)
            observedElements.delete(element)
            observedInlineSizes.delete(element)
        }
        for (const element of nextElements) {
            if (observedElements.has(element)) continue
            observedElements.add(element)
            observedInlineSizes.set(element, element.getBoundingClientRect().width)
            resizeObserver.observe(element)
        }
    }

    const handleWheel = (event: WheelEvent) => {
        navigationAnchor = null
        if (event.deltaY < 0) {
            leavingBottom = true
            setMode('history-read')
        }
        else if (event.deltaY > 0) {
            leavingBottom = false
        }
    }

    const handleScroll = () => {
        if (layoutAnchors.size > 0 || navigationAnchor) return
        const atBottom = isAtBottom()
        // Firefox can deliver wheel before APZ updates scrollTop; do not relatch during that gap.
        if (leavingBottom && atBottom) {
            setMode('history-read')
            return
        }
        if (atBottom) {
            setMode('bottom-follow')
            leavingBottom = false
            return
        }
        const directManipulationMoved = (pointerActive || touchActive)
            && directManipulationStart !== null
            && Math.abs(container.scrollTop - directManipulationStart) > BOTTOM_EPSILON
        if (leavingBottom || directManipulationMoved) {
            setMode('history-read')
            leavingBottom = false
            return
        }
        // Initial/streamed layout can emit scroll with a temporary bottom gap without user intent.
        if (mode === 'bottom-follow') scheduleLayout()
    }

    const startDirectManipulation = () => {
        navigationAnchor = null
        directManipulationStart ??= container.scrollTop
        container.setAttribute(DIRECT_MANIPULATION_ATTRIBUTE, '')
    }
    const finishDirectManipulation = () => {
        if (pointerActive || touchActive) return
        container.removeAttribute(DIRECT_MANIPULATION_ATTRIBUTE)
        directManipulationStart = null
        scheduleLayout()
    }
    const startPointer = () => {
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
        touchStartY = event.touches?.[0]?.clientY ?? null
    }
    const moveTouch = (event: TouchEvent) => {
        const currentY = event.touches?.[0]?.clientY
        if (
            !touchActive
            || touchStartY === null
            || currentY === undefined
            || currentY - touchStartY <= TOUCH_INTENT_THRESHOLD
        ) return

        // Safari may defer scroll until after touchend, so record downward-drag intent during the gesture.
        leavingBottom = true
        setMode('history-read')
    }
    const endTouch = () => {
        touchActive = false
        touchStartY = null
        finishDirectManipulation()
    }

    const scrollToElement = (element: HTMLElement, options: ScrollElementOptions) => {
        if (destroyed || !container.contains(element)) return
        const elementRect = element.getBoundingClientRect()
        const containerRect = container.getBoundingClientRect()
        const offset = options.block === 'start'
            ? elementRect.top - containerRect.top
            : elementRect.bottom - containerRect.bottom
        leavingBottom = false
        setMode('history-read')
        navigationAnchor = options.followLayout
            ? {
                element,
                fraction: 0,
                position: options.block === 'start'
                    ? containerRect.top
                    : containerRect.bottom - elementRect.height,
            }
            : null
        container.scrollTo({
            top: container.scrollTop + offset,
            behavior: options.behavior,
        })
        if (navigationAnchor) scheduleLayout()
    }

    const scrollToEdge = (edge: 'top' | 'bottom', behavior: ScrollBehavior) => {
        if (destroyed) return
        leavingBottom = false
        navigationAnchor = null
        setMode(edge === 'bottom' && behavior === 'instant'
            ? 'bottom-follow'
            : 'history-read')
        container.scrollTo({
            top: edge === 'bottom' ? maxScrollTop() : 0,
            behavior,
        })
    }

    const getLoadedMessages = () => Array.from(
        container.querySelectorAll<HTMLElement>('[data-chat-index]'),
    )
        .map(element => ({
            element,
            index: Number.parseInt(element.getAttribute('data-chat-index') ?? '', 10),
        }))
        .filter(message => Number.isFinite(message.index))
        .sort((a, b) => a.index - b.index)

    const navigateMessage = (
        direction: 'prev' | 'next',
        behavior: ScrollBehavior = 'smooth',
    ) => {
        if (destroyed) return
        const messages = getLoadedMessages()
        if (messages.length === 0) return

        const containerRect = container.getBoundingClientRect()
        let currentPosition = messages.findIndex(message =>
            message.element.getBoundingClientRect().bottom
                > containerRect.top + MESSAGE_NAVIGATION_THRESHOLD)
        if (currentPosition < 0) currentPosition = messages.length - 1

        if (direction === 'next') {
            const next = messages[currentPosition + 1]
            if (next) scrollToElement(next.element, { block: 'start', behavior })
            else scrollToEdge('bottom', behavior)
            return
        }

        const current = messages[currentPosition]
        const currentTop = current.element.getBoundingClientRect().top
        const target = currentTop < containerRect.top - MESSAGE_NAVIGATION_THRESHOLD
            ? current
            : messages[currentPosition - 1]
        if (target) scrollToElement(target.element, { block: 'start', behavior })
    }

    const preserveElementPosition = (
        element: HTMLElement,
        options: PreserveElementOptions = {},
    ) => {
        if (destroyed || !container.contains(element)) return () => {}
        const { edge = 'bottom', followLayout = false } = options
        const token = Symbol('chat-layout-anchor')
        const atBottom = isAtBottom()
        const elementRect = element.getBoundingClientRect()
        const fraction = edge === 'viewport-bottom' && elementRect.height > 0
            ? Math.max(0, Math.min(1,
                (container.getBoundingClientRect().bottom - elementRect.top) / elementRect.height))
            : edge === 'top' ? 0 : 1
        const anchor: LayoutAnchor = atBottom
            ? { element: null, fraction: 1, position: 0 }
            : {
                element,
                fraction,
                position: elementRect.top + elementRect.height * fraction,
            }
        layoutAnchors.set(token, anchor)
        setMode(atBottom ? 'bottom-follow' : 'history-read')

        let released = false
        return () => {
            if (released || destroyed) return
            released = true
            alignLayoutAnchor(anchor)
            layoutAnchors.delete(token)
            // A second JS anchor at the native-anchored bottom would add scroll writes on every resize.
            if (followLayout && anchor.element) navigationAnchor = anchor
            scheduleLayout()
        }
    }

    const preserveViewportPosition = (
        options: Pick<PreserveElementOptions, 'followLayout'> = {},
    ) => {
        const containerRect = container.getBoundingClientRect()
        const visibleElement = Array.from(
            container.querySelectorAll<HTMLElement>(LAYOUT_ELEMENT_SELECTOR),
        ).find((element) => {
            const rect = element.getBoundingClientRect()
            return rect.bottom > containerRect.top && rect.top < containerRect.bottom
        })
        return visibleElement
            ? preserveElementPosition(visibleElement, {
                edge: 'top',
                followLayout: options.followLayout,
            })
            : () => {}
    }

    // Chat children disable native anchoring, so resizing a message above the reader shifts their position.
    const preserveReaderBelow = (element: HTMLElement) => {
        if (destroyed || !container.contains(element)) return () => {}
        if (element.getBoundingClientRect().top >= container.getBoundingClientRect().top) {
            return () => {}
        }
        return preserveElementPosition(element, { edge: 'bottom' })
    }

    // Without native anchoring, a body swap's temporary shrink clamps scrollTop permanently.
    // Hold only visible history messages to avoid pinning off-screen content or releasing bottom-follow.
    const preserveVisibleElement = (element: HTMLElement) => {
        if (destroyed || mode === 'bottom-follow' || !container.contains(element)) return () => {}
        const rect = element.getBoundingClientRect()
        const containerRect = container.getBoundingClientRect()
        if (rect.bottom <= containerRect.top || rect.top >= containerRect.bottom) return () => {}
        return preserveElementPosition(element, { edge: 'viewport-bottom' })
    }

    const handleObservedLayout = (entries: ResizeObserverEntry[] = []) => {
        // Mobile browser chrome resizes during touch gestures; bottom corrections must not compete.
        if (destroyed || pointerActive || touchActive) return
        let horizontalLayoutChanged = false
        for (const entry of entries) {
            const inlineSize = entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width
            const previousSize = observedInlineSizes.get(entry.target)
            observedInlineSizes.set(entry.target, inlineSize)
            if (previousSize !== undefined && previousSize !== inlineSize) {
                horizontalLayoutChanged = true
            }
        }
        if (horizontalLayoutChanged) {
            // Sidebar animation resizes every message; defer writes until ResizeObserver finishes.
            scheduleLayout()
            return
        }
        if (followsNativeBottomAnchor()) {
            // Limit JS writes to phase corrections so they do not fight native anchoring.
            if (alignBottomPhase()) scrollToActualBottom()
            return
        }
        scheduleLayout()
    }

    resizeObserver = typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(handleObservedLayout)
    const mutationObserver = typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            refreshResizeObservations()
            handleObservedLayout()
        })

    refreshResizeObservations()
    mutationObserver?.observe(container, { childList: true, subtree: true })
    container.addEventListener('wheel', handleWheel, { passive: true })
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
        preserveReaderBelow,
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
            navigationAnchor = null
            container.removeAttribute(DIRECT_MANIPULATION_ATTRIBUTE)
            container.removeAttribute(HISTORY_READ_ATTRIBUTE)
            cancelAnimationFrame(layoutFrame)
            container.removeEventListener('wheel', handleWheel)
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
