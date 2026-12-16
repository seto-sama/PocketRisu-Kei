// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    createChatScrollController,
    didNewResponseComplete,
    getCompletedResponseAction,
    type ChatResponseSnapshot,
} from './chatScroll'
import { BILINGUAL_LINE_SELECTOR, composeBilingualHtml } from 'src/ts/translator/bilingual'

afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

function responseSnapshot(overrides: Partial<ChatResponseSnapshot> = {}): ChatResponseSnapshot {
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

function setScrollMetrics(container: HTMLElement, metrics: { scrollHeight: number; clientHeight: number }) {
    let scrollTop = container.scrollTop
    Object.defineProperties(container, {
        scrollHeight: {
            configurable: true,
            // CSSOM rounds scrollHeight, but scrollTop clamps to the fractional layout extent.
            get: () => Math.round(metrics.scrollHeight),
        },
        clientHeight: {
            configurable: true,
            get: () => metrics.clientHeight,
        },
        scrollTop: {
            configurable: true,
            get: () => scrollTop,
            set: value => {
                scrollTop = Math.max(0, Math.min(Number(value), metrics.scrollHeight - metrics.clientHeight))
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

function touch(target: EventTarget, type: 'touchstart' | 'touchmove', clientY: number) {
    const event = new Event(type)
    Object.defineProperty(event, 'touches', { value: [{ clientY }] })
    target.dispatchEvent(event)
}

function createController(container: HTMLElement) {
    document.body.appendChild(container)
    return createChatScrollController(container)
}

function createFractionalLayout() {
    vi.stubGlobal('devicePixelRatio', 1.25)
    const observers = installLayoutObservers()
    const container = document.createElement('div')
    const phase = document.createElement('div')
    const target = document.createElement('article')
    const end = document.createElement('div')
    phase.setAttribute('data-chat-scroll-phase', '')
    end.setAttribute('data-chat-scroll-anchor', '')
    container.append(phase, target, end)
    const layout = { above: 0, reply: 200 }
    const spacer = () => parseFloat(phase.style.height || '0')
    const top = () => layout.above + spacer()
    const bottom = () => top() + layout.reply
    setScrollMetrics(container, {
        clientHeight: 200,
        get scrollHeight() {
            return bottom()
        },
    })
    container.scrollTo = (({ top }: ScrollToOptions) => {
        container.scrollTop = top!
        container.dispatchEvent(new Event('scroll'))
    }) as typeof container.scrollTo
    container.getBoundingClientRect = () => new DOMRect(0, 0, 100, 200)
    phase.getBoundingClientRect = () => new DOMRect(0, 0, 100, spacer())
    target.getBoundingClientRect = () => new DOMRect(0, top() - container.scrollTop, 100, layout.reply)
    end.getBoundingClientRect = () => new DOMRect(0, bottom() - container.scrollTop - 1, 100, 1)
    const controller = createController(container)
    observers.flushFrames()
    return { observers, container, target, end, layout, controller }
}

function createRerenderLayout() {
    const observers = installLayoutObservers()
    const container = document.createElement('div')
    const metrics = { scrollHeight: 2000, clientHeight: 200 }
    setScrollMetrics(container, metrics)
    container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
    // happy-dom lays out no text, so a character sits at its block's top unless a test places it.
    const textRects = new Map<Node, () => DOMRect>()
    const boxOf = (node: Node) =>
        textRects.get(node)?.() ?? (node instanceof Element ? node : node.parentElement!).getBoundingClientRect()
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
        const first = boxOf(
            this.startContainer instanceof Text
                ? this.startContainer
                : this.startContainer.childNodes[this.startOffset],
        )
        const last = boxOf(
            this.endContainer instanceof Text ? this.endContainer : this.endContainer.childNodes[this.endOffset - 1],
        )
        return new DOMRect(first.left, first.top, first.width, last.bottom - first.top)
    })
    const addMessage = (layoutTop: number, height: number | (() => number)) => {
        const message = document.createElement('div')
        message.getBoundingClientRect = () =>
            new DOMRect(0, layoutTop - container.scrollTop, 300, typeof height === 'number' ? height : height())
        container.appendChild(message)
        return message
    }
    const paragraph = (text: string, layoutTop: number, height = 40) => {
        const element = document.createElement('p')
        element.textContent = text
        element.getBoundingClientRect = () => new DOMRect(0, layoutTop - container.scrollTop, 300, height)
        return element
    }
    const readAt = (scrollTop: number) => {
        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
        container.scrollTop = scrollTop
        container.dispatchEvent(new Event('scroll'))
    }
    return { observers, container, metrics, textRects, addMessage, paragraph, readAt }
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

        expect(
            didNewResponseComplete(
                previous,
                responseSnapshot({
                    hasContent: true,
                    isResponding: false,
                }),
            ),
        ).toBe(true)
    })

    it('does not trigger twice or across room and generation changes', () => {
        const completed = responseSnapshot({ hasContent: true, isResponding: false })
        expect(didNewResponseComplete(completed, completed)).toBe(false)

        const populated = responseSnapshot({ hasContent: true })
        expect(
            didNewResponseComplete(populated, {
                ...completed,
                roomKey: 'character:other-room',
            }),
        ).toBe(false)
        expect(
            didNewResponseComplete(populated, {
                ...completed,
                messageKey: 'other-generation',
            }),
        ).toBe(false)
    })
})

describe('completed response behavior', () => {
    it('selects scroll, notification, or no action from one policy', () => {
        expect(
            getCompletedResponseAction({
                autoScroll: true,
                alwaysScroll: false,
                buttonEnabled: true,
                nearBottom: false,
            }),
        ).toBe('notify')
        expect(
            getCompletedResponseAction({
                autoScroll: false,
                alwaysScroll: false,
                buttonEnabled: true,
                nearBottom: false,
            }),
        ).toBe('notify')
        expect(
            getCompletedResponseAction({
                autoScroll: true,
                alwaysScroll: false,
                buttonEnabled: true,
                nearBottom: true,
            }),
        ).toBe('none')
        expect(
            getCompletedResponseAction({
                autoScroll: true,
                alwaysScroll: true,
                buttonEnabled: true,
                nearBottom: false,
            }),
        ).toBe('scroll')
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

        // Native anchoring emits scroll without reader input.
        container.dispatchEvent(new Event('scroll'))
        expect(observers.pendingFrameCount).toBe(0)
        controller.destroy()
    })

    it('aligns the bottom before paint when a message reflows and the room first overflows', () => {
        const { observers, container, target, layout, end, controller } = createFractionalLayout()
        layout.reply = 999.7
        observers.notifyResize([
            {
                target,
                borderBoxSize: [{ inlineSize: 90, blockSize: layout.reply }],
                contentRect: new DOMRect(0, 0, 90, layout.reply),
                contentBoxSize: [],
                devicePixelContentBoxSize: [],
            },
        ])
        expect(container.scrollTop * devicePixelRatio).toBeCloseTo(1000)
        expect(end.getBoundingClientRect().bottom).toBeCloseTo(200)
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
        vi.spyOn(container, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 100, 200))
        vi.spyOn(phase, 'getBoundingClientRect').mockImplementation(() => {
            const height = Number.parseFloat(phase.style.height || '0')
            return new DOMRect(0, 0, 100, height)
        })
        let anchorBottom = 200
        vi.spyOn(nativeAnchor, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, anchorBottom - 1, 100, 1),
        )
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

    it('falls back to the message when the paragraph being read is hidden for editing', () => {
        const { observers, container, metrics, addMessage, paragraph, readAt } = createRerenderLayout()
        let messageHeight = 600
        const message = addMessage(1000, () => messageHeight)
        const text = paragraph('Naruto is truly a legend.', 1300, 100)
        message.appendChild(text)
        const controller = createController(container)
        observers.flushFrames()
        readAt(1200)

        const release = controller.preserveElementPosition(message, { followLayout: true })
        text.getBoundingClientRect = () => new DOMRect()
        messageHeight = 1000
        metrics.scrollHeight = 2400
        release()
        observers.notifyResize()
        observers.flushFrames()

        expect(container.scrollTop).toBe(1400)
        controller.destroy()
    })

    const SOURCE = [
        'The rain kept falling on the old roof.',
        'He did not answer for a long time.',
        'Morning came without a sound.',
    ]
    const TRANSLATION = [
        '낡은 지붕 위로 비가 계속 내렸다.',
        '그는 오랫동안 대답하지 않았다.',
        '아침은 소리 없이 찾아왔다.',
    ]
    const paragraphs = (texts: string[]) => texts.map(text => `<p>${text}</p>`).join('')
    const quoted = (texts: string[]) =>
        `<p>${texts[0]}</p><blockquote><p>${texts[1]}</p></blockquote><p>${texts[2]}</p>`
    const FIXTURES = {
        quoted: { original: quoted(SOURCE), translated: quoted(TRANSLATION) },
        merged: {
            original: paragraphs(SOURCE),
            translated: `<p>${TRANSLATION[0]}<br>${TRANSLATION[1]}</p><p>${TRANSLATION[2]}</p>`,
        },
        glossed: {
            original: paragraphs(['Alice watched the rain fall on the old roof.', ...SOURCE.slice(1)]),
            translated: `<p>앨리스(Alice)는 낡은 지붕 위로 비가 내리는 것을 지켜봤다.<br>${TRANSLATION[1]}</p><p>${TRANSLATION[2]}</p>`,
        },
    }
    it.each([
        ['quoted', 'original', 'bilingual', 1250, 1450],
        ['quoted', 'translated', 'bilingual', 1250, 1600],
        ['quoted', 'bilingual', 'original', 1450, 1250],
        ['quoted', 'bilingual', 'translated', 1580, 1230],
        ['merged', 'original', 'bilingual', 1250, 1450],
        ['merged', 'bilingual', 'original', 1450, 1250],
        ['glossed', 'original', 'bilingual', 1250, 1450],
    ] as const)(
        'keeps the matched text start in place when a %s %s view switches to %s',
        (fixture, from, to, readTop, expected) => {
            const { original, translated } = FIXTURES[fixture]
            const views = { original, translated, bilingual: composeBilingualHtml(original, translated, 'ko') }
            const { observers, container, metrics, textRects, addMessage, readAt } = createRerenderLayout()
            const at = (top: number, height: number) => () => new DOMRect(0, top - container.scrollTop, 300, height)
            let messageHeight = 0
            const message = addMessage(1000, () => messageHeight)
            const show = (view: keyof typeof views) => {
                message.innerHTML = views[view]
                let top = 1000
                for (const element of message.querySelectorAll('p')) {
                    const blockTop = top
                    if (view === 'bilingual') {
                        let runTop: number | null = null
                        for (const node of element.childNodes) {
                            if (node instanceof Element && node.matches(BILINGUAL_LINE_SELECTOR)) {
                                textRects.set(node.firstChild!, at(top, 150))
                                top += 150
                                runTop = null
                                continue
                            }
                            if (runTop === null) {
                                runTop = top
                                top += 250
                            }
                            textRects.set(node.firstChild ?? node, at(runTop, 250))
                        }
                    } else top += 200
                    element.getBoundingClientRect = at(blockTop, top - blockTop)
                }
                messageHeight = top - 1000
                metrics.scrollHeight = 1400 + messageHeight
            }
            show(from)
            const controller = createController(container)
            observers.flushFrames()
            readAt(readTop)

            const release = controller.preserveElementPosition(message, { followLayout: true })
            show(to)
            release()
            observers.notifyResize()
            observers.flushFrames()

            expect(container.scrollTop).toBe(expected)
            controller.destroy()
        },
    )

    it.each([
        ['original', 'bilingual', 1250, 1370],
        ['bilingual', 'translated', 1300, 1180],
        ['bilingual', 'original', 1250, 1190],
    ] as const)(
        'keeps the styled dialogue or narration read in place when the %s view switches to %s',
        (from, to, readTop, expected) => {
            const quote = (text: string) => `<mark risu-mark="blockquote2">"${text}"</mark>`
            const original = `<p>She smiled at the door. ${quote('Are you coming with me tonight?')} She asked quietly. ${quote('I will wait for you by the gate.')}</p>`
            const translated = `<p>그녀는 문 쪽을 보며 미소 지었다. ${quote('오늘 밤 나랑 같이 갈 거야?')} 그녀가 조용히 물었다. ${quote('문 옆에서 기다릴게.')}</p>`
            const views = { original, translated, bilingual: composeBilingualHtml(original, translated, 'ko') }
            const { observers, container, metrics, textRects, addMessage, readAt } = createRerenderLayout()
            const at = (top: number, height: number) => () => new DOMRect(0, top - container.scrollTop, 300, height)
            let messageHeight = 0
            const message = addMessage(1000, () => messageHeight)
            const show = (view: keyof typeof views) => {
                message.innerHTML = views[view]
                const paragraph = message.querySelector('p')!
                let top = 1000
                for (const node of paragraph.childNodes) {
                    const height = !node.textContent?.trim()
                        ? 0
                        : node instanceof Element && node.matches(BILINGUAL_LINE_SELECTOR)
                          ? 60
                          : 100
                    const box = at(top, height)
                    if (node instanceof Element) {
                        node.getBoundingClientRect = box
                        for (const text of node.querySelectorAll('*')) text.getBoundingClientRect = box
                        for (const text of [...node.childNodes, ...node.querySelectorAll('*')].flatMap(child => [
                            ...child.childNodes,
                            child,
                        ])) {
                            if (text instanceof Text) textRects.set(text, box)
                        }
                    } else textRects.set(node, box)
                    top += height
                }
                paragraph.getBoundingClientRect = at(1000, top - 1000)
                // More of the message follows, so it spans the view and its end doesn't take over.
                messageHeight = top - 1000 + 300
                metrics.scrollHeight = 1400 + messageHeight
            }
            show(from)
            const controller = createController(container)
            observers.flushFrames()
            readAt(readTop)

            const release = controller.preserveElementPosition(message, { followLayout: true })
            show(to)
            release()
            observers.notifyResize()
            observers.flushFrames()

            expect(container.scrollTop).toBe(expected)
            controller.destroy()
        },
    )

    it.each([
        ['the paragraph filling the view when the message spans it', true, 1380],
        ['the message end over any paragraph when it shows', false, 1560],
    ] as const)('holds %s', (_label, paragraphBelow, expected) => {
        const { observers, container, metrics, addMessage, paragraph, readAt } = createRerenderLayout()
        const below = paragraphBelow ? 200 : 0
        let messageHeight = 400 + below
        const message = addMessage(1000, () => messageHeight)
        const render = (firstHeight: number, secondHeight: number) =>
            message.replaceChildren(
                paragraph('The rain kept falling.', 1000, firstHeight),
                paragraph('He did not answer.', 1000 + firstHeight, secondHeight),
                ...(paragraphBelow ? [paragraph('Morning came.', 1000 + firstHeight + secondHeight, below)] : []),
            )
        render(220, 180)
        const controller = createController(container)
        observers.flushFrames()
        readAt(1200)

        const release = controller.preserveVisibleElement(message, { followLayout: true })
        messageHeight += 360
        metrics.scrollHeight += 360
        render(400, 360)
        release()
        observers.notifyResize()
        observers.flushFrames()

        expect(container.scrollTop).toBe(expected)
        controller.destroy()
    })

    it.each([
        [
            'a right-click',
            'before',
            (container: HTMLElement) => container.dispatchEvent(new PointerEvent('pointerdown', { button: 2 })),
        ],
        [
            'a long-press on a resting finger',
            'before',
            (container: HTMLElement) => {
                container.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }))
                touch(container, 'touchstart', 100)
            },
        ],
        ['a tap during an earlier hold', 'after', (container: HTMLElement) => touch(container, 'touchstart', 100)],
    ] as const)('keeps a hold through %s', (_label, order, press) => {
        const { observers, container, metrics, addMessage, paragraph, readAt } = createRerenderLayout()
        let messageHeight = 600
        const message = addMessage(1000, () => messageHeight)
        message.appendChild(paragraph('My heart swells with grandeur.', 1300, 100))
        const controller = createController(container)
        observers.flushFrames()
        readAt(1200)

        if (order === 'before') press(container)
        const release = controller.preserveElementPosition(message, { followLayout: true })
        if (order === 'after') press(container)
        messageHeight = 1000
        metrics.scrollHeight = 2400
        message.replaceChildren(paragraph('My heart swells with grandeur.', 1500, 100))
        release()
        observers.notifyResize()
        observers.flushFrames()

        expect(container.scrollTop).toBe(1400)
        controller.destroy()
    })

    it.each([
        [
            'a re-render during a touch scroll',
            'before',
            (container: HTMLElement) => {
                touch(container, 'touchstart', 100)
                touch(container, 'touchmove', 140)
            },
        ],
        [
            'a wheel during a hold',
            'after',
            (container: HTMLElement) => container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 })),
        ],
        [
            'a scroll key during a hold',
            'after',
            (_container: HTMLElement) => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' })),
        ],
    ] as const)('leaves the position to the reader on %s', (_label, order, takeOver) => {
        const { observers, container, metrics, addMessage, readAt } = createRerenderLayout()
        const reading = addMessage(1000, 600)
        const controller = createController(container)
        observers.flushFrames()
        readAt(1200)

        if (order === 'before') takeOver(container)
        const release = controller.preserveVisibleElement(reading)
        if (order === 'after') takeOver(container)
        container.scrollTop = 900
        metrics.scrollHeight = 2400
        observers.notifyResize()
        observers.flushFrames()
        release()
        observers.flushFrames()

        expect(container.scrollTop).toBe(900)
        controller.destroy()
    })

    it('lets a scroll key take the reader up from the bottom', () => {
        const { observers, container } = createRerenderLayout()
        const controller = createController(container)
        observers.flushFrames()
        expect(container.scrollTop).toBe(1800)

        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
        container.scrollTop = 1600
        container.dispatchEvent(new Event('scroll'))
        observers.flushFrames()

        expect(container.scrollTop).toBe(1600)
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

    it('keeps the middle of what shows of a message proportional through later resizing', () => {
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
        message.getBoundingClientRect = () => new DOMRect(0, messageLayoutTop - container.scrollTop, 300, messageHeight)
        const viewportMiddleFraction = () => (100 - message.getBoundingClientRect().top) / messageHeight
        const controller = createController(container)
        observers.flushFrames()
        container.scrollTop = 1000
        container.dispatchEvent(new Event('scroll'))

        const release = controller.preserveElementPosition(message, { followLayout: true })

        messageHeight = 2000
        metrics.scrollHeight += 1000
        observers.notifyResize()
        observers.flushFrames()
        expect(viewportMiddleFraction()).toBeCloseTo(0.2)
        release()

        messageHeight = 2500
        metrics.scrollHeight += 500
        observers.notifyResize()
        observers.flushFrames()
        expect(viewportMiddleFraction()).toBeCloseTo(0.2)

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
        { label: 'a fully visible message', viewportTop: 50, edge: 'top' },
        { label: 'a message whose header scrolled away', viewportTop: -50, edge: 'bottom' },
    ] as const)('holds the edge the reader sees for $label', ({ viewportTop, edge }) => {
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
        let messageLayoutTop = viewportTop + initialScrollTop
        message.getBoundingClientRect = () => new DOMRect(0, messageLayoutTop - container.scrollTop, 300, messageHeight)
        const edgePosition = () => {
            const rect = message.getBoundingClientRect()
            return edge === 'bottom' ? rect.bottom : rect.top
        }
        const controller = createController(container)
        observers.flushFrames()
        container.scrollTop = initialScrollTop
        container.dispatchEvent(new Event('scroll'))
        const originalEdgePosition = edgePosition()

        const release = controller.preserveElementPosition(message)
        messageLayoutTop += 50
        messageHeight = 200
        metrics.scrollHeight += 150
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
        visibleMessage.getBoundingClientRect = () => new DOMRect(0, messageLayoutTop - container.scrollTop, 300, 100)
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

    it('pins a growing reply on the device grid until the reader takes over', () => {
        const { observers, container, layout, target, end, controller } = createFractionalLayout()
        layout.above = 800.3
        layout.reply = 100
        controller.scrollToElement(target, { behavior: 'instant', followLayout: true })
        const release = controller.preserveVisibleElement(target)
        layout.reply = 125.5
        observers.notifyResize()
        expect(end.getBoundingClientRect().bottom).toBeCloseTo(200)

        const expectPinned = () => {
            expect(target.getBoundingClientRect().top).toBeCloseTo(0)
            const deviceOffset = container.scrollTop * devicePixelRatio
            expect(deviceOffset).toBeCloseTo(Math.round(deviceOffset))
        }
        layout.reply = 256.2
        observers.notifyResize()
        expectPinned()
        release()
        layout.above += 19.5
        observers.notifyResize()
        expectPinned()

        container.dispatchEvent(new Event('pointerdown'))
        window.dispatchEvent(new Event('pointerup'))
        layout.above += 200
        observers.notifyResize()
        observers.flushFrames()
        expect(target.getBoundingClientRect().top).toBeCloseTo(200)
        controller.destroy()
    })

    it('moves to the next message, then to the bottom after the last', () => {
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
