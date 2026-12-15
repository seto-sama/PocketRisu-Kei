// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    db: {
        translatorType: 'llm',
        translator: 'ko',
        translateBeforeHTMLFormatting: false,
    },
    getLLMCache: vi.fn(async () => null),
    translateHTML: vi.fn(),
}))

vi.mock('../../ts/stores.svelte', () => ({
    DBState: { db: mocks.db },
}))
vi.mock('../../ts/translator/translationCache', () => ({
    getLLMCache: mocks.getLLMCache,
    subscribeLLMTranslationCache: () => () => {},
}))
vi.mock('../../ts/translator/translator', () => ({
    translateHTML: mocks.translateHTML,
}))
vi.mock('../../ts/parser/parser', () => ({
    postTranslationParse: (value: string) => value,
}))
import { createChatBodyRenderController, hasSharedTranslationTask } from './chatBodyRenderController.svelte'

function createDeferredTranslation() {
    let resolve!: (value: string) => void
    let signal: AbortSignal | undefined
    let publish: ((text: string) => void) | undefined
    const completion = new Promise<string>(done => {
        resolve = done
    })
    mocks.translateHTML.mockImplementationOnce(
        async (
            _value: string,
            _reverse: boolean,
            _character: unknown,
            _chatId: number,
            _regenerate: boolean,
            taskSignal: AbortSignal,
            onSnapshot?: (text: string) => void,
        ) => {
            publish = onSnapshot
            signal = taskSignal
            return completion
        },
    )
    return {
        resolve,
        publish: (text: string) => publish!(text),
        getSignal: () => signal,
    }
}

function renderTranslation(
    controller: ReturnType<typeof createChatBodyRenderController>,
    options: { retranslate?: boolean; onPreview?: (html: string) => void } = {},
) {
    return controller.renderTranslation({
        onPreview: options.onPreview,
        data: 'source',
        charArg: null,
        chatId: 0,
        retranslate: options.retranslate ?? false,
        translationCacheKey: 'source',
        parseMarkdown: async value => value,
        translationTaskKey: 'room:message:swipe:0',
    })
}

describe('chat body translation task lifetime', () => {
    beforeEach(() => {
        mocks.db.translatorType = 'llm'
        mocks.db.translateBeforeHTMLFormatting = false
        mocks.getLLMCache.mockResolvedValue(null)
        mocks.translateHTML.mockReset()
    })

    it('shares one request when two bodies miss the same cache concurrently', async () => {
        const deferred = createDeferredTranslation()
        const first = createChatBodyRenderController(() => {})
        const second = createChatBodyRenderController(() => {})
        const results = Promise.all([renderTranslation(first), renderTranslation(second)])
        await expect.poll(() => deferred.getSignal()).toBeDefined()
        deferred.resolve('translated')
        await expect(results).resolves.toEqual(['translated', 'translated'])
        expect(mocks.translateHTML).toHaveBeenCalledOnce()
        first.dispose()
        second.dispose()
    })

    it.each([
        { retranslate: false, cached: null },
        { retranslate: true, cached: 'older translation' },
    ])('rejoins a pending translation after remount with cached value $cached', async ({ retranslate, cached }) => {
        mocks.getLLMCache.mockResolvedValue(cached)
        const deferred = createDeferredTranslation()
        const first = createChatBodyRenderController(() => {})
        const original = renderTranslation(first, { retranslate, onPreview: vi.fn() })
        await expect.poll(() => deferred.getSignal()).toBeDefined()

        first.dispose()
        expect(deferred.getSignal()?.aborted).toBe(false)
        deferred.publish('partial')

        const changes: number[] = []
        const restored = createChatBodyRenderController(delta => changes.push(delta))
        const onPreview = vi.fn()
        const resumed = renderTranslation(restored, { onPreview })
        await expect.poll(() => onPreview).toHaveBeenCalledWith('partial')
        deferred.resolve('fresh translation')

        await expect(original).rejects.toMatchObject({ name: 'AbortError' })
        await expect(resumed).resolves.toBe('fresh translation')
        expect(mocks.translateHTML).toHaveBeenCalledOnce()
        expect(changes).toEqual([1, -1])
        expect(hasSharedTranslationTask('room:message:swipe:0')).toBe(false)
        restored.dispose()
    })

    it('aborts an LLM translation on explicit cancellation', async () => {
        const deferred = createDeferredTranslation()
        let cancel: (() => void) | null = null
        const controller = createChatBodyRenderController(
            () => {},
            nextCancel => (cancel = nextCancel),
        )
        const result = renderTranslation(controller)
        await expect.poll(() => cancel).not.toBeNull()

        cancel?.()

        expect(deferred.getSignal()?.aborted).toBe(true)
        deferred.resolve('translated')
        await result
        controller.dispose()
    })

    it('aborts non-LLM translation work when its chat body is disposed', async () => {
        mocks.db.translatorType = 'google'
        const deferred = createDeferredTranslation()
        const controller = createChatBodyRenderController(() => {})
        const result = renderTranslation(controller)
        await expect.poll(() => deferred.getSignal()).toBeDefined()

        controller.dispose()

        expect(deferred.getSignal()?.aborted).toBe(true)
        deferred.resolve('translated')
        await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    })

    it.each([true, false])(
        'shows widgets as their markers finish and aligns source at completion (before HTML %s)',
        async beforeHtml => {
            mocks.db.translateBeforeHTMLFormatting = beforeHtml
            const widget = '<div translate="no">Widget</div>'
            const deferred = createDeferredTranslation()
            const controller = createChatBodyRenderController(() => {})
            const onPreview = vi.fn()
            const result = controller.renderTranslation({
                data: '<p>Hello</p>' + widget,
                charArg: null,
                chatId: 0,
                retranslate: false,
                translationCacheKey: null,
                parseMarkdown: async value => value,
                translationTaskKey: 'room:preview',
                showSource: true,
                onPreview,
            })
            await vi.waitFor(() => expect(deferred.getSignal()).toBeDefined())
            deferred.publish('<p>안녕</p><x-notrans n="0"></x-not')
            await vi.waitFor(() => expect(onPreview).toHaveBeenCalledWith('<p>안녕</p>'))
            deferred.publish('<p>안녕</p><x-notrans n="0"></x-notrans>')
            await vi.waitFor(() => expect(onPreview).toHaveBeenLastCalledWith('<p>안녕</p>' + widget))
            deferred.resolve('<p>안녕하세요</p>')
            const html = await result
            expect(html).toContain('Widget')
            expect(html?.includes('Hello')).toBe(beforeHtml)
            controller.dispose()
        },
    )

    it('puts the current widget into a cached translation keyed by the masked source', async () => {
        const widget = '<div translate="no"><button risu-btn="widget-refresh">new</button></div>'
        const maskedKey = '<p>Hello</p><x-notrans n="0"></x-notrans>'
        mocks.translateHTML.mockResolvedValueOnce('<p>Hallo</p><x-notrans n="0"></x-notrans>')
        const controller = createChatBodyRenderController(() => {})

        const html = await controller.renderTranslation({
            data: 'source',
            charArg: null,
            chatId: 0,
            retranslate: false,
            translationCacheKey: maskedKey,
            parseMarkdown: async () => `<p>Hello</p>${widget}`,
            translationTaskKey: 'room:message:swipe:0',
        })

        expect(mocks.translateHTML.mock.calls[0][0]).toBe(maskedKey)
        expect(html).toBe(`<p>Hallo</p>${widget}`)
        controller.dispose()
    })
})
