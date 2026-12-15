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
    ParseMarkdown: vi.fn(async (value: string) => value),
    postTranslationParse: (value: string) => value,
}))
import { createChatBodyRenderController, hasSharedTranslationTask } from './chatBodyRenderController.svelte'

function createDeferredTranslation() {
    let resolve!: (value: string) => void
    let signal: AbortSignal | undefined
    let publish: ((text: string) => void) | undefined
    let taskCompleted = false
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
            const result = await completion
            taskCompleted = true
            return result
        },
    )
    return {
        resolve,
        publish: (text: string) => publish!(text),
        getSignal: () => signal,
        isCompleted: () => taskCompleted,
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

    it('keeps an issued LLM translation alive when its chat body is disposed', async () => {
        const deferred = createDeferredTranslation()
        const controller = createChatBodyRenderController(() => {})
        const result = renderTranslation(controller)
        await expect.poll(() => deferred.getSignal()).toBeDefined()
        expect(hasSharedTranslationTask('room:message:swipe:0')).toBe(true)

        controller.dispose()

        expect(deferred.getSignal()?.aborted).toBe(false)
        deferred.resolve('translated')
        await expect(result).rejects.toMatchObject({ name: 'AbortError' })
        expect(deferred.isCompleted()).toBe(true)
    })

    it('rejoins an issued LLM translation after its chat body is remounted', async () => {
        const deferred = createDeferredTranslation()
        const firstController = createChatBodyRenderController(() => {})
        const firstResult = renderTranslation(firstController, { onPreview: vi.fn() })
        await expect.poll(() => deferred.getSignal()).toBeDefined()

        firstController.dispose()
        deferred.publish('partial')

        const taskChanges: number[] = []
        const restoredController = createChatBodyRenderController(delta => taskChanges.push(delta))
        expect(restoredController.getActiveTranslationCacheKey('room:message:swipe:0')).toBe('source')
        expect(restoredController.isTranslationBusy(false, false, 'room:message:swipe:0')).toBe(true)
        const onPreview = vi.fn()
        const restoredResult = renderTranslation(restoredController, { onPreview })
        await vi.waitFor(() => expect(onPreview).toHaveBeenCalledWith('partial'))

        deferred.resolve('translated')
        await expect(firstResult).rejects.toMatchObject({ name: 'AbortError' })
        await expect(restoredResult).resolves.toBe('translated')
        expect(hasSharedTranslationTask('room:message:swipe:0')).toBe(false)
        expect(mocks.translateHTML).toHaveBeenCalledTimes(1)
        expect(taskChanges).toEqual([1, -1])
        restoredController.dispose()
    })

    it('rejoins an issued retranslation after remount even when an older cache exists', async () => {
        mocks.getLLMCache.mockResolvedValue('older cached translation')
        const deferred = createDeferredTranslation()
        const firstController = createChatBodyRenderController(() => {})
        const firstResult = renderTranslation(firstController, { retranslate: true })
        await expect.poll(() => deferred.getSignal()).toBeDefined()

        firstController.dispose()

        const taskChanges: number[] = []
        const restoredController = createChatBodyRenderController(delta => taskChanges.push(delta))
        expect(restoredController.isTranslationBusy(false, false, 'room:message:swipe:0')).toBe(true)
        const restoredResult = renderTranslation(restoredController)
        await expect.poll(() => taskChanges).toContain(1)
        expect(mocks.translateHTML).toHaveBeenCalledTimes(1)

        deferred.resolve('fresh translation')
        await expect(firstResult).rejects.toMatchObject({ name: 'AbortError' })
        await expect(restoredResult).resolves.toBe('fresh translation')
        expect(taskChanges).toEqual([1, -1])
        restoredController.dispose()
    })

    it('still aborts an LLM translation on explicit cancellation', async () => {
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

    it('still aborts non-LLM translation work when its chat body is disposed', async () => {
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
