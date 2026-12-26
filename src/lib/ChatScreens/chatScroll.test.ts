// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChatScrollController, didNewResponseComplete, type ChatResponseSnapshot } from './chatScroll'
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

function createOverflowLayout() {
  const observers = installLayoutObservers()
  const container = document.createElement('div')
  const metrics = { scrollHeight: 1000, clientHeight: 200 }
  setScrollMetrics(container, metrics)
  const controller = createController(container)
  observers.flushFrames()
  return { observers, container, metrics, controller }
}

function createFractionalLayout() {
  vi.stubGlobal('devicePixelRatio', 1.25)
  const observers = installLayoutObservers()
  const container = document.createElement('div')
  const phase = document.createElement('div')
  const target = document.createElement('article')
  const following = document.createElement('article')
  target.className = 'risu-chat'
  following.className = 'risu-chat'
  const end = document.createElement('div')
  phase.setAttribute('data-chat-scroll-phase', '')
  end.setAttribute('data-chat-scroll-anchor', '')
  container.append(phase, target, following, end)
  const layout = { above: 0, reply: 200, below: 0 }
  const spacer = () => parseFloat(phase.style.height || '0')
  const top = () => layout.above + spacer()
  const height = () => layout.reply + parseFloat(target.style.paddingBottom || '0')
  const bottom = () => top() + height() + layout.below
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
  target.getBoundingClientRect = () => new DOMRect(0, top() - container.scrollTop, 100, height())
  following.getBoundingClientRect = () => new DOMRect(0, top() + height() - container.scrollTop, 100, layout.below)
  end.getBoundingClientRect = () => new DOMRect(0, bottom() - container.scrollTop - 1, 100, 1)
  const controller = createController(container)
  observers.flushFrames()
  const resizeReply = (contentHeight: number) => {
    layout.reply = contentHeight
    observers.notifyResize([
      {
        target,
        borderBoxSize: [{ inlineSize: 100, blockSize: height() }],
        contentRect: new DOMRect(0, 0, 100, contentHeight),
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      },
    ])
  }
  return { observers, container, target, following, end, layout, controller, resizeReply }
}

function createFractionalHistory(scrollTop: number) {
  const room = createFractionalLayout()
  room.layout.above = 800
  room.layout.below = 400
  room.resizeReply(100)
  room.container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
  room.container.scrollTo({ top: scrollTop })
  return room
}

function expectPhysicalPixelOffset(cssPixels: number) {
  const offset = cssPixels * devicePixelRatio
  expect(offset).toBeCloseTo(Math.round(offset))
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
      this.startContainer instanceof Text ? this.startContainer : this.startContainer.childNodes[this.startOffset],
    )
    const last = boxOf(
      this.endContainer instanceof Text ? this.endContainer : this.endContainer.childNodes[this.endOffset - 1],
    )
    return new DOMRect(first.left, first.top, first.width, last.bottom - first.top)
  })
  const at = (top: number, height: number) => () => new DOMRect(0, top - container.scrollTop, 300, height)
  const addMessage = (layoutTop: number | (() => number), height: number | (() => number)) => {
    const message = document.createElement('div')
    message.className = 'chat-message-container'
    message.getBoundingClientRect = () =>
      at(typeof layoutTop === 'number' ? layoutTop : layoutTop(), typeof height === 'number' ? height : height())()
    container.appendChild(message)
    return message
  }
  const paragraph = (text: string, layoutTop: number, height = 40) => {
    const element = document.createElement('p')
    element.textContent = text
    element.getBoundingClientRect = at(layoutTop, height)
    return element
  }
  const readAt = (scrollTop: number) => {
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
    container.scrollTop = scrollTop
    container.dispatchEvent(new Event('scroll'))
  }
  const swapBody = (message: HTMLElement, readTop: number, replace: () => void) => {
    const controller = createController(container)
    observers.flushFrames()
    readAt(readTop)
    const release = controller.preserveVisibleElement(message, { followLayout: true })
    replace()
    release()
    observers.notifyResize()
    observers.flushFrames()
    controller.destroy()
    return container.scrollTop
  }
  return { observers, container, metrics, textRects, at, addMessage, paragraph, readAt, swapBody }
}

describe('new response completion timing', () => {
  it('waits for a streaming response to finish', () => {
    const previous = responseSnapshot({ hasContent: false })
    const firstToken = responseSnapshot({ hasContent: true })
    const completed = responseSnapshot({ hasContent: true, isResponding: false })
    expect(didNewResponseComplete(previous, firstToken)).toBe(false)
    expect(didNewResponseComplete(firstToken, completed)).toBe(true)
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
    observers.flushFrames()
    // Native anchoring emits scroll without reader input.
    container.dispatchEvent(new Event('scroll'))
    observers.flushFrames()
    expect(scrollTop).toBe(843.35)
    expect(writes).toBe(0)
    controller.destroy()
  })

  it('aligns the bottom before paint when a message reflows and the room first overflows', () => {
    const { container, layout, end, controller, resizeReply } = createFractionalLayout()
    layout.above = 0.5
    resizeReply(999.2)
    expect(container.scrollTop * devicePixelRatio).toBeCloseTo(1000)
    expect(end.getBoundingClientRect().bottom).toBeCloseTo(200)
    controller.destroy()
  })

  it('keeps later messages on the same device pixel rows while a visible translation streams', () => {
    const { container, target, following, controller, resizeReply } = createFractionalHistory(840)
    controller.preserveVisibleElement(target, { followLayout: true })()
    const initialTop = following.getBoundingClientRect().top
    for (const height of [119.5, 139, 158.5, 140.2]) {
      resizeReply(height)
      expect(following.getBoundingClientRect().top).toBeCloseTo(initialTop)
      expectPhysicalPixelOffset(container.scrollTop)
    }
    controller.destroy()
  })

  it('lets a wheel gesture continue while an earlier message grows above the viewport', () => {
    const { container, following, observers, controller, resizeReply } = createFractionalHistory(940)
    resizeReply(119.5)
    container.scrollTo({ top: 920 })
    observers.flushFrames()
    expect(container.scrollTop).toBe(920)
    expectPhysicalPixelOffset(following.getBoundingClientRect().top)
    controller.destroy()
  })

  it('does not pull a reader back when an upward wheel precedes Firefox scrollTop', () => {
    const { observers, container, metrics, controller } = createOverflowLayout()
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
    const { observers, container, metrics, controller } = createOverflowLayout()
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
    touch(container, 'touchstart', 100)
    touch(container, 'touchmove', 140)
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
    vi.spyOn(nativeAnchor, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, anchorBottom - 1, 100, 1))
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

  it('restores an on-screen message whose re-render briefly clamps a history reader', () => {
    const { observers, container, metrics, addMessage } = createRerenderLayout()
    const above = addMessage(0, 100)
    const reading = addMessage(1000, 600)
    const controller = createController(container)
    observers.flushFrames()
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
    const replaceBody = (element: HTMLElement) => {
      const readingPosition = 1200
      container.scrollTop = readingPosition
      container.dispatchEvent(new Event('scroll'))
      const release = controller.preserveVisibleElement(element)
      metrics.scrollHeight = 1300
      // Reassigning makes the mock clamp the way a browser layout does.
      container.scrollTop = readingPosition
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
  const quoted = (texts: string[]) => `<p>${texts[0]}</p><blockquote><p>${texts[1]}</p></blockquote><p>${texts[2]}</p>`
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
      const { metrics, textRects, at, addMessage, swapBody } = createRerenderLayout()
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
      expect(swapBody(message, readTop, () => show(to))).toBe(expected)
    },
  )

  it.each([
    ['blockquote2', 'original', 'bilingual', 1250, 1370],
    ['blockquote2', 'bilingual', 'translated', 1300, 1180],
    ['blockquote2', 'bilingual', 'original', 1250, 1190],
    ['quote2', 'translated', 'bilingual', 1250, 1370],
  ] as const)(
    'keeps the %s dialogue or narration read in place when the %s view switches to %s',
    (mark, from, to, readTop, expected) => {
      const quote = (text: string) => `<mark risu-mark="${mark}">"${text}"</mark>`
      const original = `<p>She smiled at the door. ${quote('Are you coming with me tonight?')} She asked quietly. ${quote('I will wait for you by the gate.')}</p>`
      const translated = `<p>그녀는 문 쪽을 보며 미소 지었다. ${quote('오늘 밤 나랑 같이 갈 거야?')} 그녀가 조용히 물었다. ${quote('문 옆에서 기다릴게.')}</p>`
      const views = { original, translated, bilingual: composeBilingualHtml(original, translated, 'ko') }
      const { metrics, textRects, at, addMessage, swapBody } = createRerenderLayout()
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
          const elements = node instanceof Element ? [node, ...node.querySelectorAll('*')] : []
          for (const element of elements) element.getBoundingClientRect = box
          for (const text of [node, ...elements.flatMap(element => [...element.childNodes])]) {
            if (text instanceof Text) textRects.set(text, box)
          }
          top += height
        }
        paragraph.getBoundingClientRect = at(1000, top - 1000)
        // More of the message follows, so it spans the view and its end doesn't take over.
        messageHeight = top - 1000 + 300
        metrics.scrollHeight = 1400 + messageHeight
      }
      show(from)
      expect(swapBody(message, readTop, () => show(to))).toBe(expected)
    },
  )

  it.each([
    ['the largest line of a paragraph', TRANSLATION, 1280],
    ['the largest line when the final text rewords every line', ['첫째 줄이다.', '둘째 줄이다.', '셋째 줄이다.'], 1280],
    [
      'the next largest line when the final text splits the largest',
      [TRANSLATION[0], '바뀐 문장이다.', '덧붙인 문장이다.', TRANSLATION[2]],
      1380,
    ],
  ])('holds %s when source lines appear between its lines', (_label, final, expected) => {
    const { metrics, textRects, at, addMessage, swapBody } = createRerenderLayout()
    const lines = (texts: string[]) => `<p>${texts.join('<br>')}</p>`
    let messageHeight = 0
    const message = addMessage(1000, () => messageHeight)
    const show = (html: string) => {
      message.innerHTML = html
      let top = 1000
      for (const node of message.querySelector('p')!.childNodes) {
        if (!node.textContent) continue
        const source = node instanceof Element && node.matches(BILINGUAL_LINE_SELECTOR)
        const height = source ? 50 : 150
        textRects.set(source ? node.firstChild! : node, at(top, height))
        top += height
      }
      messageHeight = top - 1000 + 300
      metrics.scrollHeight = 1400 + messageHeight
    }
    show(lines(TRANSLATION))
    const bilingual = composeBilingualHtml(lines(SOURCE), lines(final), 'ko')
    expect(swapBody(message, 1180, () => show(bilingual))).toBe(expected)
  })

  it('holds the text of a list item above its sublist', () => {
    const { textRects, at, addMessage, swapBody } = createRerenderLayout()
    const list = (item: string, child: string) => `<ul><li>${item}<ul><li>${child}</li></ul></li></ul>`
    const message = addMessage(1000, 800)
    const show = (html: string, itemTop: number, childTop: number) => {
      message.innerHTML = html
      const texts = document.createTreeWalker(message, NodeFilter.SHOW_TEXT)
      while (texts.nextNode()) {
        const text = texts.currentNode as Text
        if (text.data === TRANSLATION[0]) textRects.set(text, at(itemTop, 200))
        else if (text.data === TRANSLATION[1]) textRects.set(text, at(childTop, 200))
        else textRects.set(text, at(text.data === SOURCE[0] ? itemTop - 50 : childTop - 50, 50))
      }
    }
    const translated = list(TRANSLATION[0], TRANSLATION[1])
    show(translated, 1000, 1200)
    const bilingual = composeBilingualHtml(list(SOURCE[0], SOURCE[1]), translated, 'ko')
    expect(swapBody(message, 1050, () => show(bilingual, 1050, 1300))).toBe(1100)
  })

  it('distinguishes reordered words when a paragraph is inserted above the reader', () => {
    const { addMessage, paragraph, swapBody } = createRerenderLayout()
    const message = addMessage(1000, 800)
    message.append(paragraph('blue sky', 1200, 200))
    const prepend = () => message.replaceChildren(paragraph('sky blue', 1200, 100), paragraph('blue sky', 1300, 200))
    expect(swapBody(message, 1200, prepend)).toBe(1300)
  })

  it('holds a repeated line that the translation merged with its twin', () => {
    const { textRects, at, addMessage, paragraph, swapBody } = createRerenderLayout()
    const message = addMessage(1000, 800)
    message.append(paragraph('Echo', 1000, 150), paragraph('Echo', 1150, 150))
    const merged = () => {
      message.innerHTML = composeBilingualHtml('<p>Echo</p><p>Echo</p>', '<p>메아리</p>', 'ko')
      const line = message.querySelector(BILINGUAL_LINE_SELECTOR)!
      line.getBoundingClientRect = at(1000, 100)
      textRects.set(line.firstChild!, at(1000, 50))
      textRects.set(line.lastChild!, at(1050, 50))
      textRects.set(line.nextSibling!, at(1100, 150))
    }
    expect(swapBody(message, 1180, merged)).toBe(1080)
  })

  it.each([
    ['the largest visible paragraph', 'none', 1490],
    ['the paragraph above the sticky footer', 'footer', 1410],
    ['the paragraph above the fixed composer', 'composer', 1410],
    ['the paragraph above when the fixed composer covers the message end', 'covered-end', 1410],
    ['the message end when visible', 'end', 1600],
  ] as const)('holds %s', (_label, cover, expected) => {
    const { metrics, addMessage, paragraph, swapBody } = createRerenderLayout()
    let messageHeight = cover === 'end' ? 400 : cover === 'covered-end' ? 380 : 600
    const lastHeight = messageHeight - 290
    const message = addMessage(1000, () => messageHeight)
    const overlay = document.createElement('div')
    overlay.getBoundingClientRect = () => new DOMRect(0, 140, 300, 60)
    if (cover === 'footer') overlay.className = 'chat-toolbar-sticky-footer-layer'
    if (cover === 'composer' || cover === 'covered-end') {
      overlay.setAttribute('data-chat-composer', '')
      document.body.append(overlay)
    }
    const render = (scale: number) =>
      message.replaceChildren(
        paragraph('The rain kept falling.', 1000, 210 * scale),
        paragraph('He did not answer.', 1000 + 210 * scale, 80 * scale),
        paragraph('Morning came.', 1000 + 290 * scale, lastHeight * scale),
        ...(cover === 'footer' ? [overlay] : []),
      )
    render(1)
    const grow = () => {
      metrics.scrollHeight += messageHeight
      messageHeight *= 2
      render(2)
    }
    expect(swapBody(message, 1200, grow)).toBe(expected)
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

  it('lets navigation replace a hold that is still open', () => {
    const { observers, container, addMessage, readAt } = createRerenderLayout()
    const reading = addMessage(1000, 600)
    const target = addMessage(300, 200)
    container.scrollTo = (({ top }: ScrollToOptions) => (container.scrollTop = top!)) as typeof container.scrollTo
    const controller = createController(container)
    observers.flushFrames()
    readAt(1200)
    const release = controller.preserveVisibleElement(reading, { followLayout: true })
    controller.scrollToElement(target, { behavior: 'instant' })
    release()
    observers.notifyResize()
    observers.flushFrames()
    expect(container.scrollTop).toBe(300)
    controller.destroy()
  })

  it('keeps the middle of what shows of a message proportional through later resizing', () => {
    const { observers, container, metrics, addMessage, readAt } = createRerenderLayout()
    let height = 1000
    const message = addMessage(900, () => height)
    const controller = createController(container)
    observers.flushFrames()
    readAt(1000)
    const release = controller.preserveElementPosition(message, { followLayout: true })
    const resize = (next: number) => {
      metrics.scrollHeight += next - height
      height = next
      observers.notifyResize()
      observers.flushFrames()
    }
    const fraction = () => (100 - message.getBoundingClientRect().top) / height
    resize(2000)
    expect(fraction()).toBeCloseTo(0.2)
    release()
    resize(2500)
    expect(fraction()).toBeCloseTo(0.2)
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -24 }))
    const { scrollTop } = container
    resize(3000)
    expect(container.scrollTop).toBe(scrollTop)
    controller.destroy()
  })

  it.each([
    { label: 'a fully visible message', viewportTop: 50, edge: 'top' },
    { label: 'a message whose header scrolled away', viewportTop: -50, edge: 'bottom' },
  ] as const)('holds the edge the reader sees for $label', ({ viewportTop, edge }) => {
    const { observers, container, metrics, addMessage, readAt } = createRerenderLayout()
    let messageHeight = 100
    let messageLayoutTop = 1000 + viewportTop
    const message = addMessage(
      () => messageLayoutTop,
      () => messageHeight,
    )
    const edgePosition = () => message.getBoundingClientRect()[edge]
    const controller = createController(container)
    observers.flushFrames()
    readAt(1000)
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
    const { observers, container, metrics, addMessage, readAt } = createRerenderLayout()
    let messageLayoutTop = 120
    const visibleMessage = addMessage(() => messageLayoutTop, 100)
    const controller = createController(container)
    observers.flushFrames()
    readAt(100)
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

  it('centers the search match above the composer as the message renders and is translated', () => {
    const { observers, container, addMessage, paragraph } = createRerenderLayout()
    const bold = [new DOMRect(80, 0, 20, 16), new DOMRect(0, 20, 60, 16)]
    vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue([
      new DOMRect(50, 0, 30, 16),
      ...bold,
      ...bold,
    ] as unknown as DOMRectList)
    const composer = document.createElement('div')
    composer.setAttribute('data-chat-composer', '')
    composer.getBoundingClientRect = () => new DOMRect(0, 160, 300, 40)
    document.body.append(composer)
    const message = addMessage(300, 1500)
    const body = document.createElement('div')
    body.className = 'chattext'
    message.append(body)
    container.scrollTo = (({ top }: ScrollToOptions) => (container.scrollTop = top!)) as typeof container.scrollTo
    const controller = createController(container)
    const excerpt = { before: 'under the ', match: 'lantern', after: ' at dusk' }
    controller.scrollToElement(message, { behavior: 'instant', followLayout: true, excerpt })
    expect(container.scrollTop).toBe(300)
    const render = (...paragraphs: HTMLElement[]) => {
      body.replaceChildren(...paragraphs)
      observers.notifyMutation()
    }
    render(paragraph('A lantern.', 320), paragraph('They met under the lantern at dusk.', 700))
    expect(container.scrollTop).toBe(640)
    const marks = () => [...message.querySelectorAll<HTMLElement>('.risu-search-highlight span')]
    expect(marks().map(({ style }) => [style.left, style.top, style.width])).toEqual([
      ['50px', '0px', '50px'],
      ['0px', '20px', '60px'],
    ])
    render(paragraph('Unrelated.', 320))
    expect(container.scrollTop).toBe(300)
    expect(marks()).toEqual([])
    render(paragraph('They met under the lantern at dusk.', 700))
    expect(marks()).toHaveLength(2)
    message.querySelector('.risu-search-highlight')!.dispatchEvent(new Event('animationend'))
    render(paragraph('A lantern.', 320), paragraph('They met under the lantern at dusk.', 900))
    expect(container.scrollTop).toBe(840)
    expect(message.querySelector('.risu-search-highlight')).toBeNull()
    controller.destroy()
  })

  it('pins a growing reply on the device grid until the reader takes over', () => {
    const { observers, container, layout, target, end, controller, resizeReply } = createFractionalLayout()
    layout.above = 800.3
    layout.reply = 100
    controller.scrollToElement(target, { behavior: 'instant', followLayout: true })
    const release = controller.preserveVisibleElement(target)
    resizeReply(125.5)
    expect(end.getBoundingClientRect().bottom).toBeCloseTo(200)
    const expectPinned = () => {
      expect(target.getBoundingClientRect().top).toBeCloseTo(0)
      expectPhysicalPixelOffset(container.scrollTop)
    }
    resizeReply(256.2)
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
})
