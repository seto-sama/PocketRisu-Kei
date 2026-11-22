// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    createChatScrollController,
    didNewResponseComplete,
    getCompletedResponseAction,
    type ChatResponseSnapshot,
} from './chatScroll'

afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
})

function responseSnapshot(
    overrides: Partial<ChatResponseSnapshot> = {},
): ChatResponseSnapshot {
    return {
        roomKey: 'character:room',
        messageKey: 'response-1',
        messageCount: 2,
        isCharacterResponse: true,
        hasContent: false,
        isResponding: true,
        ...overrides,
    }
}

function setScrollMetrics(
    container: HTMLElement,
    metrics: { scrollHeight: number; clientHeight: number },
) {
    let scrollTop = container.scrollTop
    Object.defineProperties(container, {
        scrollHeight: {
            configurable: true,
            get: () => metrics.scrollHeight,
        },
        clientHeight: {
            configurable: true,
            get: () => metrics.clientHeight,
        },
        scrollTop: {
            configurable: true,
            get: () => scrollTop,
            set: value => {
                scrollTop = Math.max(
                    0,
                    Math.min(Number(value), metrics.scrollHeight - metrics.clientHeight),
                )
            },
        },
    })
}

function installLayoutObservers() {
    let resizeCallback: ResizeObserverCallback | null = null
    let mutationCallback: MutationCallback | null = null
    class TestResizeObserver {
        constructor(callback: ResizeObserverCallback) {
            resizeCallback = callback
        }
        observe() {}
        unobserve() {}
        disconnect() {}
    }

    class TestMutationObserver {
        constructor(callback: MutationCallback) {
            mutationCallback = callback
        }
        observe() {}
        disconnect() {}
    }

    let nextFrame = 1
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    vi.stubGlobal('MutationObserver', TestMutationObserver)
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        const id = nextFrame++
        frames.set(id, callback)
        return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        frames.delete(id)
    })

    return {
        notifyResize(entries: ResizeObserverEntry[] = []) {
            resizeCallback?.(entries, {} as ResizeObserver)
        },
        notifyMutation() {
            mutationCallback?.([], {} as MutationObserver)
        },
        flushFrames() {
            const pending = [...frames.values()]
            frames.clear()
            pending.forEach(callback => callback(0))
        },
        get pendingFrameCount() {
            return frames.size
        },
    }
}

function createController(container: HTMLElement) {
    document.body.appendChild(container)
    return createChatScrollController(container)
}

function createRerenderLayout() {
    const observers = installLayoutObservers()
    const container = document.createElement('div')
    const metrics = { scrollHeight: 2000, clientHeight: 200 }
    setScrollMetrics(container, metrics)
    container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
    const addMessage = (layoutTop: number, height: number) => {
        const message = document.createElement('div')
        message.getBoundingClientRect = () => new DOMRect(0, layoutTop - container.scrollTop, 300, height)
        container.appendChild(message)
        return message
    }
    return { observers, container, metrics, addMessage }
}

describe('new response completion timing', () => {
    it('waits for a streaming response to finish', () => {
        const previous = responseSnapshot({ hasContent: false })
        const firstToken = responseSnapshot({ hasContent: true })
        const completed = responseSnapshot({ hasContent: true, isResponding: false })

        expect(didNewResponseComplete(previous, firstToken)).toBe(false)
        expect(didNewResponseComplete(firstToken, completed)).toBe(true)
    })

    it('recognizes an already-populated non-streaming response when it settles', () => {
        const previous = responseSnapshot({
            messageKey: 'user-1',
            messageCount: 1,
            isCharacterResponse: false,
            hasContent: true,
            isResponding: false,
        })

        expect(didNewResponseComplete(previous, responseSnapshot({
            hasContent: true,
            isResponding: false,
        }))).toBe(true)
    })

    it('does not trigger twice or across room and generation changes', () => {
        const completed = responseSnapshot({ hasContent: true, isResponding: false })
        expect(didNewResponseComplete(completed, completed)).toBe(false)

        const populated = responseSnapshot({ hasContent: true })
        expect(didNewResponseComplete(populated, {
            ...completed,
            roomKey: 'character:other-room',
        })).toBe(false)
        expect(didNewResponseComplete(populated, {
            ...completed,
            messageKey: 'other-generation',
        })).toBe(false)
    })
})

describe('completed response behavior', () => {
    it('selects scroll, notification, or no action from one policy', () => {
        expect(getCompletedResponseAction({
            autoScroll: true,
            alwaysScroll: false,
            buttonEnabled: true,
            nearBottom: false,
        })).toBe('notify')
        expect(getCompletedResponseAction({
            autoScroll: false,
            alwaysScroll: false,
            buttonEnabled: true,
            nearBottom: false,
        })).toBe('notify')
        expect(getCompletedResponseAction({
            autoScroll: true,
            alwaysScroll: false,
            buttonEnabled: true,
            nearBottom: true,
        })).toBe('none')
        expect(getCompletedResponseAction({
            autoScroll: true,
            alwaysScroll: true,
            buttonEnabled: true,
            nearBottom: false,
        })).toBe('scroll')
    })
})

describe('forward chat scroll controller', () => {
    it('leaves streamed bottom layout to the native scroll anchor', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const nativeAnchor = document.createElement('div')
        nativeAnchor.setAttribute('data-chat-scroll-anchor', '')
        container.appendChild(nativeAnchor)
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        let scrollTop = 0
        let writes = 0
        Object.defineProperty(container, 'scrollTop', {
            configurable: true,
            get: () => scrollTop,
            set: (value: number) => {
                scrollTop = Math.min(value, metrics.scrollHeight - metrics.clientHeight)
                writes += 1
            },
        })
        const controller = createController(container)
        observers.flushFrames()
        expect(scrollTop).toBe(800)

        writes = 0
        metrics.scrollHeight = 1044
        // Firefox zoom leaves the anchored bottom at a fractional offset.
        scrollTop = 843.35
        observers.notifyResize()
        observers.notifyMutation()
        expect(observers.pendingFrameCount).toBe(0)
        observers.flushFrames()
        expect(scrollTop).toBe(843.35)
        expect(writes).toBe(0)

        // The browser publishes the anchored scroll position atomically with
        // the new layout instead of receiving a later JavaScript correction.
        container.dispatchEvent(new Event('scroll'))
        expect(observers.pendingFrameCount).toBe(0)
        controller.destroy()
    })

    it('manually reaches the bottom before the native anchor is established', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const nativeAnchor = document.createElement('div')
        nativeAnchor.setAttribute('data-chat-scroll-anchor', '')
        container.appendChild(nativeAnchor)
        const metrics = { scrollHeight: 200, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)
        observers.flushFrames()

        metrics.scrollHeight = 1000
        observers.notifyResize()
        expect(observers.pendingFrameCount).toBe(1)
        observers.flushFrames()
        expect(container.scrollTop).toBe(800)
        controller.destroy()
    })

    it('keeps the initial bottom latch when layout emits scroll before resize', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)

        observers.flushFrames()
        expect(container.scrollTop).toBe(800)

        metrics.scrollHeight = 1120
        container.dispatchEvent(new Event('scroll'))
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(920)
        controller.destroy()
    })

    it('does not pull a reader back when an upward wheel precedes Firefox scrollTop', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)
        observers.flushFrames()

        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
        container.dispatchEvent(new Event('scroll'))
        metrics.scrollHeight = 1100
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(800)

        container.scrollTop = 740
        container.dispatchEvent(new Event('scroll'))
        metrics.scrollHeight = 1200
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(740)
        controller.destroy()
    })

    it('relatches after the reader returns to the bottom', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)
        observers.flushFrames()

        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
        container.scrollTop = 600
        container.dispatchEvent(new Event('scroll'))
        container.scrollTop = 800
        container.dispatchEvent(new Event('scroll'))

        metrics.scrollHeight = 1100
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(900)
        controller.destroy()
    })

    it('defers bottom writes during direct touch manipulation', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)
        observers.flushFrames()

        container.dispatchEvent(new Event('touchstart'))
        metrics.scrollHeight = 1100
        container.dispatchEvent(new Event('scroll'))
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(800)

        window.dispatchEvent(new Event('touchend'))
        observers.flushFrames()
        expect(container.scrollTop).toBe(900)
        controller.destroy()
    })

    it('keeps the bottom anchor released when mobile scroll arrives after touchend', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const nativeAnchor = document.createElement('div')
        nativeAnchor.setAttribute('data-chat-scroll-anchor', '')
        container.appendChild(nativeAnchor)
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)
        observers.flushFrames()

        const touchStart = new Event('touchstart')
        Object.defineProperty(touchStart, 'touches', {
            value: [{ clientY: 100 }],
        })
        container.dispatchEvent(touchStart)
        const touchMove = new Event('touchmove')
        Object.defineProperty(touchMove, 'touches', {
            value: [{ clientY: 140 }],
        })
        container.dispatchEvent(touchMove)
        window.dispatchEvent(new Event('touchend'))

        expect(container.hasAttribute('data-chat-history-read')).toBe(true)
        container.scrollTop = 700
        container.dispatchEvent(new Event('scroll'))
        metrics.scrollHeight = 1100
        observers.notifyResize()
        observers.flushFrames()

        expect(container.scrollTop).toBe(700)
        expect(container.hasAttribute('data-chat-history-read')).toBe(true)
        controller.destroy()
    })

    it('suspends native bottom correction throughout direct touch manipulation', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const phase = document.createElement('div')
        phase.setAttribute('data-chat-scroll-phase', '')
        phase.style.height = '0px'
        const nativeAnchor = document.createElement('div')
        nativeAnchor.setAttribute('data-chat-scroll-anchor', '')
        container.append(phase, nativeAnchor)
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        let scrollTop = 800
        let writes = 0
        Object.defineProperty(container, 'scrollTop', {
            configurable: true,
            get: () => scrollTop,
            set: value => {
                scrollTop = Math.min(value, metrics.scrollHeight - metrics.clientHeight)
                writes += 1
            },
        })
        vi.spyOn(container, 'getBoundingClientRect')
            .mockImplementation(() => new DOMRect(0, 0, 100, 200))
        vi.spyOn(phase, 'getBoundingClientRect').mockImplementation(() => {
            const height = Number.parseFloat(phase.style.height || '0')
            return new DOMRect(0, 0, 100, height)
        })
        let anchorBottom = 200
        vi.spyOn(nativeAnchor, 'getBoundingClientRect')
            .mockImplementation(() => new DOMRect(0, anchorBottom - 1, 100, 1))
        const controller = createController(container)
        observers.flushFrames()

        writes = 0
        container.dispatchEvent(new Event('touchstart'))
        expect(container.hasAttribute('data-chat-direct-manipulation')).toBe(true)

        anchorBottom = 199.35
        observers.notifyResize()
        observers.notifyMutation()
        observers.flushFrames()
        expect(phase.style.height).toBe('0px')
        expect(writes).toBe(0)

        window.dispatchEvent(new Event('touchend'))
        expect(container.hasAttribute('data-chat-direct-manipulation')).toBe(false)
        controller.destroy()
    })

    it('releases the bottom latch when direct manipulation actually moves', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        const controller = createController(container)
        observers.flushFrames()

        container.dispatchEvent(new Event('pointerdown'))
        container.scrollTop = 600
        container.dispatchEvent(new Event('scroll'))
        window.dispatchEvent(new Event('pointerup'))

        metrics.scrollHeight = 1100
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(600)
        controller.destroy()
    })

    it('anchors the message bottom when an edit changes its height', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const message = document.createElement('div')
        message.className = 'chat-message-container'
        container.appendChild(message)
        const metrics = { scrollHeight: 1200, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        let messageHeight = 100
        const messageLayoutTop = 120
        message.getBoundingClientRect = () => new DOMRect(
            0,
            messageLayoutTop - container.scrollTop,
            300,
            messageHeight,
        )
        const controller = createController(container)
        observers.flushFrames()
        container.scrollTop = 100
        container.dispatchEvent(new Event('scroll'))
        const originalBottom = message.getBoundingClientRect().bottom

        const release = controller.preserveElementPosition(message)
        messageHeight = 300
        metrics.scrollHeight += 200
        observers.notifyResize()
        observers.flushFrames()

        expect(message.getBoundingClientRect().bottom).toBe(originalBottom)
        expect(container.scrollTop).toBe(300)
        release()
        controller.destroy()
    })

    it('keeps the reader in place only when a message they scrolled past resizes', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const message = document.createElement('div')
        message.className = 'chat-message-container'
        container.appendChild(message)
        const metrics = { scrollHeight: 1200, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
        let messageHeight = 100
        const messageLayoutTop = 120
        message.getBoundingClientRect = () => new DOMRect(
            0,
            messageLayoutTop - container.scrollTop,
            300,
            messageHeight,
        )
        const controller = createController(container)
        observers.flushFrames()
        const resize = (height: number) => {
            const release = controller.preserveReaderBelow(message)
            metrics.scrollHeight += height - messageHeight
            messageHeight = height
            release()
            observers.flushFrames()
        }

        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
        container.scrollTop = 100
        container.dispatchEvent(new Event('scroll'))
        resize(300)
        expect(container.scrollTop).toBe(100)

        container.scrollTop = 500
        container.dispatchEvent(new Event('scroll'))
        resize(600)
        expect(container.scrollTop).toBe(800)
        controller.destroy()
    })

    it('restores an on-screen message whose re-render briefly clamps a history reader', () => {
        const { observers, container, metrics, addMessage } = createRerenderLayout()
        const above = addMessage(0, 100)
        const reading = addMessage(1000, 600)
        const controller = createController(container)
        observers.flushFrames()
        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
        const replaceBody = (element: HTMLElement) => {
            container.scrollTop = 1200
            container.dispatchEvent(new Event('scroll'))
            const release = controller.preserveVisibleElement(element)
            metrics.scrollHeight = 1300
            // Reassigning makes the mock clamp the way a browser layout does.
            container.scrollTop = container.scrollTop
            metrics.scrollHeight = 2000
            release()
            observers.flushFrames()
        }

        replaceBody(above)
        expect(container.scrollTop).toBe(1100)

        replaceBody(reading)
        expect(container.scrollTop).toBe(1200)
        controller.destroy()
    })

    it('keeps following the bottom when a re-render lands while the room is still growing', () => {
        const { observers, container, metrics, addMessage } = createRerenderLayout()
        const last = addMessage(1850, 150)
        const controller = createController(container)
        observers.flushFrames()

        metrics.scrollHeight = 2400
        controller.preserveVisibleElement(last)()
        observers.notifyMutation()
        observers.flushFrames()
        expect(container.scrollTop).toBe(2200)
        controller.destroy()
    })

    it('keeps the viewport-bottom point proportional through later message resizing', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const message = document.createElement('div')
        message.className = 'chat-message-container'
        container.appendChild(message)
        const metrics = { scrollHeight: 4000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
        let messageHeight = 1000
        const messageLayoutTop = 900
        message.getBoundingClientRect = () => new DOMRect(
            0,
            messageLayoutTop - container.scrollTop,
            300,
            messageHeight,
        )
        const viewportBottomFraction = () =>
            (container.getBoundingClientRect().bottom - message.getBoundingClientRect().top)
            / messageHeight
        const controller = createController(container)
        observers.flushFrames()
        container.scrollTop = 1000
        container.dispatchEvent(new Event('scroll'))

        const release = controller.preserveElementPosition(message, {
            edge: 'viewport-bottom',
            followLayout: true,
        })

        messageHeight = 2000
        metrics.scrollHeight += 1000
        observers.notifyResize()
        observers.flushFrames()
        expect(viewportBottomFraction()).toBeCloseTo(0.3)
        release()

        messageHeight = 2500
        metrics.scrollHeight += 500
        observers.notifyResize()
        observers.flushFrames()
        expect(viewportBottomFraction()).toBeCloseTo(0.3)

        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
        const scrollTopAfterWheel = container.scrollTop
        messageHeight = 3000
        metrics.scrollHeight += 500
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(scrollTopAfterWheel)

        controller.destroy()
    })

    it.each([
        { label: 'a fully visible message', viewportTop: 50, edge: 'bottom' },
        { label: 'a message below the viewport', viewportTop: 250, edge: 'top' },
    ] as const)('clamps viewport-bottom anchoring for $label', ({ viewportTop, edge }) => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const message = document.createElement('div')
        message.className = 'chat-message-container'
        container.appendChild(message)
        const metrics = { scrollHeight: 4000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
        const initialScrollTop = 1000
        let messageHeight = 100
        const messageLayoutTop = viewportTop + initialScrollTop
        message.getBoundingClientRect = () => new DOMRect(
            0,
            messageLayoutTop - container.scrollTop,
            300,
            messageHeight,
        )
        const edgePosition = () => {
            const rect = message.getBoundingClientRect()
            return edge === 'bottom' ? rect.bottom : rect.top
        }
        const controller = createController(container)
        observers.flushFrames()
        container.scrollTop = initialScrollTop
        container.dispatchEvent(new Event('scroll'))
        const originalEdgePosition = edgePosition()

        const release = controller.preserveElementPosition(message, {
            edge: 'viewport-bottom',
        })
        messageHeight = 200
        metrics.scrollHeight += 100
        observers.notifyResize()
        observers.flushFrames()

        expect(edgePosition()).toBe(originalEdgePosition)
        release()
        controller.destroy()
    })

    it('preserves the first visible message while older history is prepended', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const visibleMessage = document.createElement('div')
        visibleMessage.className = 'chat-message-container'
        container.appendChild(visibleMessage)
        const metrics = { scrollHeight: 1200, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
        let messageLayoutTop = 120
        visibleMessage.getBoundingClientRect = () => new DOMRect(
            0,
            messageLayoutTop - container.scrollTop,
            300,
            100,
        )
        const controller = createController(container)
        observers.flushFrames()
        container.scrollTop = 100
        container.dispatchEvent(new Event('scroll'))

        const release = controller.preserveViewportPosition({ followLayout: true })
        messageLayoutTop += 300
        metrics.scrollHeight += 300
        observers.notifyResize()
        observers.flushFrames()

        expect(container.scrollTop).toBe(400)
        expect(visibleMessage.getBoundingClientRect().top).toBe(20)
        release()

        messageLayoutTop += 200
        metrics.scrollHeight += 200
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(600)
        expect(visibleMessage.getBoundingClientRect().top).toBe(20)

        container.dispatchEvent(new Event('pointerdown'))
        window.dispatchEvent(new Event('pointerup'))
        messageLayoutTop += 100
        metrics.scrollHeight += 100
        observers.notifyResize()
        observers.flushFrames()
        expect(container.scrollTop).toBe(600)
        controller.destroy()
    })

    it('retries exact navigation as the target gains scroll range', () => {
        const observers = installLayoutObservers()
        const container = document.createElement('div')
        const target = document.createElement('div')
        container.appendChild(target)
        const metrics = { scrollHeight: 600, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
        let targetLayoutTop = 500
        target.getBoundingClientRect = () => new DOMRect(
            0,
            targetLayoutTop - container.scrollTop,
            300,
            100,
        )
        container.scrollTo = vi.fn((options: ScrollToOptions | number) => {
            const top = typeof options === 'number' ? options : options.top
            container.scrollTop = Math.min(Number(top), metrics.scrollHeight - metrics.clientHeight)
            container.dispatchEvent(new Event('scroll'))
        }) as typeof container.scrollTo
        const controller = createController(container)
        observers.flushFrames()

        controller.scrollToElement(target, {
            block: 'start',
            behavior: 'instant',
            followLayout: true,
        })
        expect(target.getBoundingClientRect().top).toBe(100)

        metrics.scrollHeight = 800
        observers.notifyResize()
        observers.flushFrames()
        expect(target.getBoundingClientRect().top).toBe(0)

        targetLayoutTop += 300
        metrics.scrollHeight += 300
        observers.notifyResize()
        observers.flushFrames()
        expect(target.getBoundingClientRect().top).toBe(0)

        container.dispatchEvent(new Event('pointerdown'))
        window.dispatchEvent(new Event('pointerup'))
        targetLayoutTop += 200
        metrics.scrollHeight += 200
        observers.notifyResize()
        observers.flushFrames()
        expect(target.getBoundingClientRect().top).toBe(200)
        controller.destroy()
    })

    it('navigates chronologically and ends at the bottom edge', () => {
        installLayoutObservers()
        const container = document.createElement('div')
        const current = document.createElement('div')
        const next = document.createElement('div')
        current.dataset.chatIndex = '0'
        next.dataset.chatIndex = '1'
        container.append(current, next)
        const metrics = { scrollHeight: 1000, clientHeight: 200 }
        setScrollMetrics(container, metrics)
        container.scrollTop = 300
        container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
        current.getBoundingClientRect = () => new DOMRect(0, -100, 300, 300)
        next.getBoundingClientRect = () => new DOMRect(0, 400, 300, 100)
        const scrollTo = vi.fn()
        container.scrollTo = scrollTo
        const controller = createController(container)

        controller.navigateMessage('next', 'instant')
        expect(scrollTo).toHaveBeenCalledWith({ top: 700, behavior: 'instant' })

        current.getBoundingClientRect = () => new DOMRect(0, -500, 300, 100)
        next.getBoundingClientRect = () => new DOMRect(0, -100, 300, 300)
        controller.navigateMessage('next', 'smooth')
        expect(scrollTo).toHaveBeenLastCalledWith({ top: 800, behavior: 'smooth' })
        controller.destroy()
    })
})
