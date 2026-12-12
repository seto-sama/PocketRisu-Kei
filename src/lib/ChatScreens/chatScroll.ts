// Native anchoring holds the bottom, or the reader's place in history; JS handles navigation and body swaps.

import { getPhysicalPixelQuantum } from 'src/ts/gui/physicalPixel'
import { QUOTE_BLOCK_SELECTOR } from 'src/ts/parser/markdownRender'
import {
    BILINGUAL_LINE_SELECTOR,
    BILINGUAL_SOURCE_SELECTOR,
    bilingualBlockParts,
    type TextPosition,
} from 'src/ts/translator/bilingual'

const BOTTOM_EPSILON = 1
const SCROLL_PHASE_EPSILON = 1 / 120
const MESSAGE_NAVIGATION_THRESHOLD = 30
const LAYOUT_ELEMENT_SELECTOR = '.chat-message-container, .risu-chat'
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
    behavior: ScrollBehavior
    followLayout?: boolean
}

type PreserveElementOptions = {
    hold?: 'reader' | 'top'
    followLayout?: boolean
}

const LANDMARK_SELECTOR = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, summary, td'

// Source and translation aliases reconnect the reading position after a view replaces the DOM.
type Landmark = Map<string, { occurrence: number, position: number }>

type LandmarkKey = {
    text: string
    occurrence: number
    start: () => DOMRect | null
}

type LandmarkUnit = {
    rect: () => DOMRect
    aliases: { text: string, start: () => DOMRect | null }[]
}

type LayoutAnchor = {
    element: HTMLElement | null
    // Proportional fallback for when the matched text is hidden or gone, as while editing.
    fraction: number
    position: number
    navigation?: boolean
    landmark?: Landmark | null
}

function textNodesOf(nodes: Node[]) {
    return nodes.flatMap((root) => {
        if (root instanceof Text) return [root]
        const texts: Text[] = []
        const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) texts.push(node)
        return texts
    })
}

function firstCharacter(texts: Text[]): TextPosition | null {
    for (const node of texts) {
        const offset = node.data.search(/\S/)
        if (offset >= 0) return { node, offset }
    }
    return null
}

function characterBox(position: TextPosition | null) {
    if (!position) return null
    const range = position.node.ownerDocument.createRange()
    range.setStart(position.node, position.offset)
    range.setEnd(position.node, position.offset + 1)
    return range.getBoundingClientRect()
}

function nodesBox(nodes: Node[]) {
    if (nodes.length === 1 && nodes[0] instanceof Element) return nodes[0].getBoundingClientRect()
    const range = nodes[0].ownerDocument!.createRange()
    range.setStartBefore(nodes[0])
    range.setEndAfter(nodes.at(-1)!)
    return range.getBoundingClientRect()
}

function blockUnit(block: Element): LandmarkUnit {
    const own = () => characterBox(firstCharacter(textNodesOf([block])))
    return {
        rect: () => block.getBoundingClientRect(),
        aliases: [
            { text: block.textContent ?? '', start: own },
            ...bilingualBlockParts(block).map(({ text, start }) => ({
                text,
                start: start ? () => characterBox(start) : own,
            })),
        ],
    }
}

// Bilingual source lines stay grouped with their following narration.
function quoteUnits(block: Element): LandmarkUnit[] {
    const segments: { nodes: Node[], line: boolean }[] = []
    let run: Node[] = []
    const endRun = () => {
        if (run.some(node => node.textContent?.trim())) segments.push({ nodes: run, line: false })
        run = []
    }
    for (const node of block.childNodes) {
        const line = node instanceof Element && node.matches(BILINGUAL_LINE_SELECTOR)
        const quote = node instanceof Element && (node.matches(QUOTE_BLOCK_SELECTOR) || !!node.querySelector(QUOTE_BLOCK_SELECTOR))
        if (!line && !quote) {
            run.push(node)
            continue
        }
        endRun()
        segments.push({ nodes: [node], line })
    }
    endRun()

    const parts = segments.map(({ nodes, line }) => {
        let text = ''
        let gloss = ''
        const own: Text[] = []
        for (const node of textNodesOf(nodes)) {
            if (!line && node.parentElement?.closest(BILINGUAL_SOURCE_SELECTOR)) gloss += node.data
            else {
                text += node.data
                own.push(node)
            }
        }
        const start = () => characterBox(firstCharacter(own))
        return { nodes, line, text, gloss, start }
    })
    const units: LandmarkUnit[] = []
    for (let index = 0; index < parts.length; index++) {
        const part = parts[index]
        const aliases = [{ text: part.text, start: part.start }]
        if (part.gloss) aliases.push({ text: part.gloss, start: part.start })
        const nodes = [...part.nodes]
        const narration = parts[index + 1]
        if (part.line && narration && !narration.line && !narration.gloss) {
            aliases.push({ text: narration.text, start: narration.start })
            nodes.push(...narration.nodes)
            index++
        }
        units.push({ rect: () => nodesBox(nodes), aliases })
    }
    return units
}

// Ignore punctuation and whitespace so dialogue matches its inline gloss.
const keyOf = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '')

function forEachLandmark(element: HTMLElement, visit: (rect: () => DOMRect, keys: LandmarkKey[]) => void) {
    const counts = new Map<string, number>()
    for (const block of element.querySelectorAll(LANDMARK_SELECTOR)) {
        // Only innermost blocks: a container would win by size and count its children's text again.
        if (block.querySelector(LANDMARK_SELECTOR)) continue
        const units = block.querySelector(QUOTE_BLOCK_SELECTOR) ? quoteUnits(block) : [blockUnit(block)]
        for (const { rect, aliases } of units) {
            const keys: LandmarkKey[] = []
            for (const { text: raw, start } of aliases) {
                const text = keyOf(raw)
                if (!text || keys.some(key => key.text === text)) continue
                const occurrence = counts.get(text) ?? 0
                counts.set(text, occurrence + 1)
                keys.push({ text, occurrence, start })
            }
            if (keys.length > 0) visit(rect, keys)
        }
    }
}

const isShown = (rect: DOMRect | null): rect is DOMRect => !!rect && (rect.width > 0 || rect.height > 0)

export type ChatScrollController = {
    scrollToElement(element: HTMLElement, options: ScrollElementOptions): void
    scrollToEdge(edge: 'top' | 'bottom', behavior: ScrollBehavior): void
    navigateMessage(direction: 'prev' | 'next', behavior?: ScrollBehavior): void
    preserveElementPosition(
        element: HTMLElement,
        options?: PreserveElementOptions,
    ): () => void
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

export function createChatScrollController(
    container: HTMLElement,
): ChatScrollController {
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
    const isAtBottom = () => isChatScrolledToBottom(
        container.scrollTop,
        container.scrollHeight,
        container.clientHeight,
    )

    const latestLayoutAnchor = () => {
        const anchors = [...layoutAnchors.values()]
        return anchors.at(-1) ?? persistentAnchor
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

        // Firefox rasterizes at the content's physical pixel phase; align it to avoid alternating device rows.
        const containerRect = container.getBoundingClientRect()
        const contentEdge = targetTop ?? (bottomAnchor.getBoundingClientRect().bottom
            - containerRect.top
            + container.scrollTop)
        const currentHeight = phaseElement.getBoundingClientRect().height
        const nextHeight = normalizeScrollPhaseHeight(
            currentHeight - contentEdge,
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
        alignScrollPhase()
        scrollToActualBottom()
    }

    const navigationTop = (element: HTMLElement, position: number) => {
        const top = () => container.scrollTop + element.getBoundingClientRect().top - position
        const requested = top()
        // A short reply is clamped to the bottom until enough text arrives to pin its start.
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
            const top = navigationTop(anchor.element, anchor.position)
            if (Math.abs(top - container.scrollTop) > SCROLL_PHASE_EPSILON) container.scrollTop = top
            return
        }
        const { landmark } = anchor
        let landmarkDelta: number | null = null
        if (landmark) {
            // Prefer the paragraph that started closest above the viewport.
            const viewTop = container.getBoundingClientRect().top
            const nearer = (position: number, than: number) => position <= viewTop
                ? than > viewTop || position > than
                : than > viewTop && position < than
            let match: { key: LandmarkKey, position: number } | null = null
            forEachLandmark(anchor.element, (_rect, keys) => {
                const key = keys.find(key => landmark.get(key.text)?.occurrence === key.occurrence)
                const position = key && landmark.get(key.text)!.position
                if (key && position !== undefined && (!match || nearer(position, match.position))) match = { key, position }
            })
            const found = match as { key: LandmarkKey, position: number } | null
            const rect = found?.key.start() ?? null
            if (found && isShown(rect)) landmarkDelta = rect.top - found.position
        }
        const rect = anchor.element.getBoundingClientRect()
        const delta = landmarkDelta ?? rect.top + rect.height * anchor.fraction - anchor.position
        if (Math.abs(delta) > Number.EPSILON) container.scrollTop += delta
    }

    const holdsDuringTouch = () => !touchMoved && Boolean(latestLayoutAnchor())

    const preserveAfterLayout = () => {
        if (destroyed || pointerActive || (touchActive && !holdsDuringTouch())) return
        if (persistentAnchor?.element
            && (!persistentAnchor.element.isConnected
                || !container.contains(persistentAnchor.element))) {
            persistentAnchor = null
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
        }
        for (const element of nextElements) {
            if (observedElements.has(element)) continue
            observedElements.add(element)
            resizeObserver.observe(element)
        }
    }

    const yieldToReader = () => {
        persistentAnchor = null
        layoutAnchors.clear()
    }

    const handleWheel = (event: WheelEvent) => {
        yieldToReader()
        if (event.deltaY < 0) {
            leavingBottom = true
            setMode('history-read')
        }
        else if (event.deltaY > 0) {
            leavingBottom = false
        }
    }

    const handleKeydown = (event: KeyboardEvent) => {
        const target = event.target
        const typing = target instanceof HTMLElement
            && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
        if (typing || !SCROLL_KEYS.has(event.key)) return
        // Ignore scroll keys handled by another scroller.
        if (target instanceof Element && target !== document.body && !container.contains(target)) return
        yieldToReader()
        // Leave bottom-follow before the key's scroll arrives.
        if (UPWARD_SCROLL_KEYS.has(event.key) || (event.key === ' ' && event.shiftKey)) {
            leavingBottom = true
            setMode('history-read')
        }
    }

    const handleScroll = () => {
        if (layoutAnchors.size > 0 || persistentAnchor) return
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
        yieldToReader()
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
            yieldToReader()
        }
        if (currentY - touchStartY <= TOUCH_INTENT_THRESHOLD) return

        // Safari may defer scroll until after touchend, so record downward-drag intent during the gesture.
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
        const containerRect = container.getBoundingClientRect()
        leavingBottom = false
        setMode('history-read')
        persistentAnchor = options.followLayout
            ? { element, fraction: 0, position: containerRect.top, navigation: true }
            : null
        container.scrollTo({
            top: persistentAnchor
                ? navigationTop(element, containerRect.top)
                : container.scrollTop + element.getBoundingClientRect().top - containerRect.top,
            behavior: options.behavior,
        })
        if (persistentAnchor) scheduleLayout()
    }

    const scrollToEdge = (edge: 'top' | 'bottom', behavior: ScrollBehavior) => {
        if (destroyed) return
        leavingBottom = false
        persistentAnchor = null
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
            if (next) scrollToElement(next.element, { behavior })
            else scrollToEdge('bottom', behavior)
            return
        }

        const current = messages[currentPosition]
        const currentTop = current.element.getBoundingClientRect().top
        const target = currentTop < containerRect.top - MESSAGE_NAVIGATION_THRESHOLD
            ? current
            : messages[currentPosition - 1]
        if (target) scrollToElement(target.element, { behavior })
    }

    const readingLandmark = (element: HTMLElement): Landmark | null => {
        const { top, bottom } = container.getBoundingClientRect()
        let best: { keys: LandmarkKey[], shown: number } | null = null
        forEachLandmark(element, (unitRect, keys) => {
            const rect = unitRect()
            const shown = Math.min(rect.bottom, bottom) - Math.max(rect.top, top)
            if (shown > 0 && shown > (best?.shown ?? 0)) best = { keys, shown }
        })
        if (!best) return null
        const landmark: Landmark = new Map()
        for (const key of (best as { keys: LandmarkKey[] }).keys) {
            const rect = key.start()
            if (isShown(rect)) landmark.set(key.text, { occurrence: key.occurrence, position: rect.top })
        }
        return landmark.size > 0 ? landmark : null
    }

    const preserveElementPosition = (
        element: HTMLElement,
        options: PreserveElementOptions = {},
    ) => {
        if (destroyed || pointerActive || touchMoved || !container.contains(element)) return () => {}
        const { hold = 'reader', followLayout = false } = options
        const token = Symbol('chat-layout-anchor')
        const atBottom = isAtBottom()
        const elementRect = element.getBoundingClientRect()
        const view = container.getBoundingClientRect()
        const spansView = hold === 'reader' && elementRect.top < view.top && elementRect.bottom > view.bottom
        const fraction = spansView
            ? ((view.top + view.bottom) / 2 - elementRect.top) / elementRect.height
            : hold === 'top' || elementRect.top >= view.top ? 0 : 1
        const anchor: LayoutAnchor = atBottom
            ? { element: null, fraction: 1, position: 0 }
            : {
                element,
                fraction,
                position: elementRect.top + elementRect.height * fraction,
                landmark: spansView ? readingLandmark(element) : null,
            }
        layoutAnchors.set(token, anchor)
        setMode(atBottom ? 'bottom-follow' : 'history-read')

        return () => {
            // A finished action must not restore an anchor canceled by scrolling.
            if (destroyed || !layoutAnchors.delete(token)) return
            alignLayoutAnchor(anchor)
            // Let native anchoring follow the bottom without extra scroll writes.
            if (followLayout && anchor.element) persistentAnchor = anchor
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
                hold: 'top',
                followLayout: options.followLayout,
            })
            : () => {}
    }

    // Hold visible history messages to prevent scrollTop clamping during body swaps.
    const preserveVisibleElement = (
        element: HTMLElement,
        options?: Pick<PreserveElementOptions, 'followLayout'>,
    ) => {
        if (destroyed || mode === 'bottom-follow' || persistentAnchor?.navigation || !container.contains(element)) return () => {}
        const rect = element.getBoundingClientRect()
        const containerRect = container.getBoundingClientRect()
        if (rect.bottom <= containerRect.top || rect.top >= containerRect.bottom) return () => {}
        return preserveElementPosition(element, options)
    }

    const handleObservedLayout = (entries?: ResizeObserverEntry[]) => {
        // Browser chrome can resize the viewport mid-gesture; do not fight touch scrolling.
        if (destroyed || pointerActive || (touchActive && !holdsDuringTouch())) return
        const viewport = entries?.find(entry => entry.target === container)
        if (viewport) {
            const width = viewport.borderBoxSize[0]?.inlineSize ?? viewport.contentRect.width
            const changed = width !== containerWidth
            containerWidth = width
            // Defer sidebar resizing, but correct individual message reflows before paint.
            if (changed) {
                scheduleLayout()
                return
            }
        }
        if (followsNativeBottomAnchor()) {
            // Limit JS writes to phase corrections so they do not fight native anchoring.
            if (alignScrollPhase()) scrollToActualBottom()
            return
        }
        // ResizeObserver runs after animation frames. Snap growing rooms before this paint.
        if (latestLayoutAnchor()?.element || (entries && mode === 'bottom-follow')) {
            cancelAnimationFrame(layoutFrame)
            layoutFrame = 0
            preserveAfterLayout()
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
