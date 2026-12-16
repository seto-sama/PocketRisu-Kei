import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cacheDeleteBatchSize, llmTranslateCachePrefix } from '../../../shared/cacheStorage.mjs'

const mocks = vi.hoisted(() => ({
    db: { translatorType: 'llm', translator: 'ko', translatorInputLanguage: 'en', characters: [] },
    notifyError: vi.fn(),
    recoverRevenantTranslationJobs: vi.fn(async () => 0),
    requestChatData: vi.fn(),
    completeRevenantTranslation: vi.fn(),
    readPersistentJsonBatch: vi.fn(async () => new Map()),
    writePersistentJson: vi.fn(),
    importTranslations: vi.fn(),
    clearTranslations: vi.fn(),
    keyPage: vi.fn(),
    removeCacheKeys: vi.fn(),
    scanContentReferences: vi.fn(),
}))

vi.mock('../storage/database.svelte', () => ({ getDatabase: () => mocks.db }))
vi.mock('../stores.svelte', () => ({
    selIdState: { selId: 0 },
}))
vi.mock('../alert.svelte', () => ({ notifyError: mocks.notifyError, notifySuccess: vi.fn() }))
vi.mock('../globalApi.svelte', () => ({ globalFetch: vi.fn() }))
vi.mock('../process/index.svelte', () => ({}))
vi.mock('../process/request/request', () => ({
    requestChatData: mocks.requestChatData,
}))
vi.mock('../process/revenant/recovery/translationRecovery', () => ({
    completeRevenantTranslation: mocks.completeRevenantTranslation,
    decodeRevenantTranslation: (value: string) => value,
    isUsableTranslationResult: (value: string | null | undefined) => Boolean(value?.trim()),
    prepareRevenantTranslationRequest: (text: string) => ({
        cacheKey: text,
        requestText: text,
        styleDecodes: [],
        operationContext: {
            kind: 'translation',
            operationId: 'translation-operation',
            cacheKey: text,
            styleDecodes: [],
            replaceExisting: false,
            target: null,
        },
    }),
    recoverRevenantTranslationJobs: mocks.recoverRevenantTranslationJobs,
}))
vi.mock('./presets', () => ({
    defaultTranslatorPrompt: 'Translate {{slot::content}} to {{slot}}',
    getCurrentTranslatorPresetFromState: () => ({
        prompt: '',
    }),
}))
vi.mock('../parser/chatML', () => ({ parseChatML: () => null }))
vi.mock('../parser/markdownRender', () => ({ applyMarkdownToNode: vi.fn() }))
vi.mock('../process/modules', () => ({ getModuleRegexScripts: () => [] }))
vi.mock('../process/scripts', () => ({ processScriptFull: vi.fn() }))
vi.mock('../util', () => ({ getNodetextToSentence: vi.fn() }))
vi.mock('../notificationSound', () => ({ playNotificationSound: vi.fn() }))
vi.mock('../storage/autoStorage', () => ({
    forageStorage: {
        Init: vi.fn(),

        keyPage: mocks.keyPage,
        realStorage: {
            importTranslations: mocks.importTranslations,
            clearTranslations: mocks.clearTranslations,
            removeCacheKeys: mocks.removeCacheKeys,
            scanContentReferences: mocks.scanContentReferences,
        },
    },
}))
vi.mock('../storage/persistentKv', async importOriginal => ({
    ...(await importOriginal<typeof import('../storage/persistentKv')>()),
    listPersistentKeyPage: vi.fn(async () => ({ keys: ['remaining-key'], total: 1 })),
    makeHashedStorageKey: vi.fn(async (_prefix: string, key: string) => key),
    readPersistentJson: vi.fn(async () => null),
    readPersistentJsonBatch: mocks.readPersistentJsonBatch,
    removePersistentKey: vi.fn(),
    writePersistentJson: mocks.writePersistentJson,
}))

import {
    clearLLMCache,
    prepareUnusedLLMCacheCleanup,
    copyLLMCache,
    getLLMCache,
    importLLMCacheFromJSON,
    listLLMCacheEntries,
    setLLMCache,
    subscribeLLMTranslationCache,
} from './translationCache'
import { runPromptTranslator, runTranslator, translate, translateHTML, translateVox } from './translator'
import { canUndo, clearUndoHistory, undoLastAction } from '../undo'
import { removePersistentKey } from '../storage/persistentKv'

describe('translation lifecycle', () => {
    beforeEach(() => {
        clearUndoHistory()
        vi.clearAllMocks()
        mocks.db.translator = 'ko'
        mocks.requestChatData.mockReset()
        mocks.completeRevenantTranslation.mockReset()
        mocks.readPersistentJsonBatch.mockReset()
        mocks.readPersistentJsonBatch.mockResolvedValue(new Map())
    })

    it.each(['complete', 'error', 'abort'])('only commits complete translation streams (%s)', async outcome => {
        let stream!: ReadableStreamDefaultController<Record<string, string>>
        mocks.requestChatData.mockResolvedValue({
            type: 'streaming',
            result: new ReadableStream({
                start(controller) {
                    stream = controller
                },
            }),
        })
        mocks.completeRevenantTranslation.mockImplementation(async (_, __, text) => text)
        const preview = vi.fn()
        const controller = new AbortController()
        const result = translateHTML('Sample', false, '', -1, false, controller.signal, preview)
        stream.enqueue({ 0: '일부' })
        await vi.waitFor(() => expect(preview).toHaveBeenCalledWith('일부'))
        expect(mocks.requestChatData.mock.calls[0][0].useStreaming).toBe(true)
        expect(mocks.completeRevenantTranslation).not.toHaveBeenCalled()
        if (outcome === 'complete') {
            stream.enqueue({ 0: '전체' })
            stream.close()
            await expect(result).resolves.toBe('전체')
            expect(mocks.completeRevenantTranslation).toHaveBeenCalledTimes(1)
            return
        }
        if (outcome === 'abort') {
            controller.abort()
            await expect(result).rejects.toMatchObject({ name: 'AbortError' })
        } else {
            stream.error(new Error('Disconnected'))
            await expect(result).resolves.toBe('Sample')
        }
        expect(mocks.completeRevenantTranslation).not.toHaveBeenCalled()
    })

    it('skips model requests for empty HTML while still honoring cancellation', async () => {
        await expect(translateHTML('', false, '', -1)).resolves.toBe('')
        expect(mocks.requestChatData).not.toHaveBeenCalled()

        const controller = new AbortController()
        const reason = new Error('Cancelled')
        controller.abort(reason)
        await expect(translateHTML('', false, '', -1, false, controller.signal)).rejects.toBe(reason)
    })

    it('returns the source without model requests when the translator language is disabled', async () => {
        mocks.db.translator = ''
        await expect(translate('hello', false)).resolves.toBe('hello')
        await expect(translateHTML('<p>hello</p>', false, '', -1)).resolves.toBe('<p>hello</p>')
        await expect(
            runPromptTranslator('hello', {
                preset: { id: 'dialog', name: 'Dialog', prompt: 'Translate {{slot::content}}' },
                modelPresetId: 'model',
            }),
        ).resolves.toBe('hello')
        expect(mocks.requestChatData).not.toHaveBeenCalled()
    })

    it('still translates VOICEVOX speech to Japanese when the translator language is disabled', async () => {
        mocks.db.translator = ''
        mocks.requestChatData.mockResolvedValueOnce({ type: 'success', result: 'こんにちは' })
        mocks.completeRevenantTranslation.mockResolvedValueOnce('こんにちは')
        await expect(translateVox('hello')).resolves.toBe('こんにちは')
        expect(mocks.requestChatData).toHaveBeenCalledOnce()
    })

    it('delegates failure cleanup to the shared retain-success policy', async () => {
        let requestArg: Record<string, unknown> | undefined
        mocks.requestChatData.mockImplementationOnce(async arg => {
            requestArg = arg
            return {
                type: 'fail',
                noRetry: true,
                result: 'Requests ending with a model turn are not supported.',
            }
        })

        await expect(runTranslator('hello', false, 'ko', 'en')).resolves.toBe('hello')

        expect(requestArg?.revenantAuxiliaryResultPolicy).toBe('retain-success')
        expect(mocks.notifyError).toHaveBeenCalledWith('Requests ending with a model turn are not supported.')
    })

    it('does not read or write the translation cache for an ephemeral prompt translation', async () => {
        let requestArg: Record<string, unknown> | undefined
        mocks.requestChatData.mockImplementationOnce(async arg => {
            requestArg = arg
            return { type: 'success', result: 'translated' }
        })

        await expect(
            runPromptTranslator('hello', {
                preset: {
                    id: 'dialog-preset',
                    name: 'Dialog preset',
                    prompt: 'Translate {{slot::content}}',
                },
                modelPresetId: 'model-preset',
                cache: false,
            }),
        ).resolves.toBe('translated')

        expect(mocks.recoverRevenantTranslationJobs).not.toHaveBeenCalled()
        expect(mocks.completeRevenantTranslation).not.toHaveBeenCalled()
        expect(requestArg?.revenantOperationContext).toBeUndefined()
        expect(requestArg?.revenantAuxiliaryResultPolicy).toBeUndefined()
        expect(mocks.readPersistentJsonBatch).not.toHaveBeenCalled()
        expect(mocks.writePersistentJson).not.toHaveBeenCalled()
    })

    it('keeps line breaks between lines of one translated chunk', async () => {
        let requestArg: { formated: { role: string; content: string }[] } | undefined
        mocks.requestChatData.mockImplementationOnce(async arg => {
            requestArg = arg
            return { type: 'success', result: 'translated' }
        })
        mocks.completeRevenantTranslation.mockResolvedValueOnce('translated')

        await runTranslator('first\nsecond', false, 'ko', 'en')
        expect(requestArg?.formated.find(message => message.role === 'user')?.content).toBe('first\nsecond')
    })

    it('falls back to the source when a successful request completes empty', async () => {
        mocks.requestChatData.mockResolvedValue({
            type: 'success',
            result: '',
        })
        mocks.completeRevenantTranslation.mockResolvedValue('   ')

        await expect(runTranslator('hello', false, 'ko', 'en')).resolves.toBe('hello')
        expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(String))
    })

    it('treats a legacy empty persistent cache entry as a cache miss', async () => {
        mocks.readPersistentJsonBatch.mockResolvedValue(new Map([['legacy-empty', { key: 'legacy-empty', value: '' }]]))

        await expect(getLLMCache('legacy-empty')).resolves.toBeNull()
    })

    it('never links a translation to a blank source', async () => {
        mocks.readPersistentJsonBatch.mockResolvedValue(
            new Map([
                ['', { key: '', value: 'stray translation' }],
                ['source', { key: 'source', value: 'translated' }],
            ]),
        )

        await expect(getLLMCache('')).resolves.toBeNull()
        await expect(copyLLMCache('source', ' ')).resolves.toBe(false)
        expect(mocks.writePersistentJson).not.toHaveBeenCalled()
    })

    it('invalidates local translations after a partial server import and a full clear', async () => {
        await setLLMCache('bulk', 'previous')
        mocks.importTranslations.mockResolvedValueOnce({ count: 1, failed: 1 })
        const changed = vi.fn()
        const unsubscribe = subscribeLLMTranslationCache(changed)
        try {
            expect(await importLLMCacheFromJSON(new Blob(['{}']))).toEqual({ count: 1, failed: 1 })
            mocks.readPersistentJsonBatch.mockResolvedValueOnce(new Map([['bulk', { key: 'bulk', value: 'updated' }]]))
            expect(await getLLMCache('bulk')).toBe('updated')
            await clearLLMCache()
            expect(await getLLMCache('bulk')).toBeNull()
            expect(changed).toHaveBeenCalledTimes(2)
        } finally {
            unsubscribe()
        }
    })

    it('offers no cleanup when all translation cache entries are referenced', async () => {
        const key = llmTranslateCachePrefix + 'a'.repeat(64) + '.json'
        mocks.keyPage.mockResolvedValueOnce({ keys: [key], sizes: [55] })
        mocks.scanContentReferences.mockResolvedValueOnce({ keys: [key] })
        expect(await prepareUnusedLLMCacheCleanup(vi.fn())).toBeNull()
        expect(mocks.removeCacheKeys).not.toHaveBeenCalled()
    })

    it('protects used keys, stops on a failed delete batch and refreshes the cache once', async () => {
        const keys = Array.from(
            { length: cacheDeleteBatchSize * 2 + 2 },
            (_, i) => llmTranslateCachePrefix + String(i).padStart(64, '0') + '.json',
        )
        mocks.keyPage.mockResolvedValueOnce({ keys, sizes: keys.map((_, i) => (i ? 2 : 999)) })
        mocks.scanContentReferences.mockResolvedValueOnce({ keys: [keys[0]] })
        mocks.removeCacheKeys.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('interrupted'))
        const progress = vi.fn()
        const changed = vi.fn()
        const unsubscribe = subscribeLLMTranslationCache(changed)
        try {
            const plan = await prepareUnusedLLMCacheCleanup(vi.fn())
            expect(plan).toMatchObject({ count: keys.length - 1, bytes: 2 * (keys.length - 1) })
            expect(mocks.removeCacheKeys).not.toHaveBeenCalled()
            await expect(plan!.remove(progress)).rejects.toThrow('interrupted')
            expect(mocks.removeCacheKeys).toHaveBeenCalledTimes(2)
            expect(mocks.removeCacheKeys.mock.calls[0][0]).toEqual(keys.slice(1, cacheDeleteBatchSize + 1))
            expect(progress).toHaveBeenCalledExactlyOnceWith(cacheDeleteBatchSize)
            mocks.readPersistentJsonBatch.mockResolvedValue(
                new Map([['remaining-key', { key: 'remaining-key', value: 'stored' }]]),
            )
            await listLLMCacheEntries({ limit: 1, offset: 0, search: '' })
            expect(changed).toHaveBeenCalledExactlyOnceWith(null, null)
        } finally {
            unsubscribe()
        }
    })

    it('undoes manual cache edits through the shared history and announces each restored value', async () => {
        const key = 'editable-translation'
        await setLLMCache(key, 'original')
        expect(canUndo()).toBe(false)
        const changed = vi.fn()
        const unsubscribe = subscribeLLMTranslationCache(changed)
        try {
            await setLLMCache(key, 'first edit', { undo: true })
            await setLLMCache(key, 'second edit', { undo: true })
            changed.mockClear()
            expect(await undoLastAction()).toBe(true)
            expect(await getLLMCache(key)).toBe('first edit')
            expect(await undoLastAction()).toBe(true)
            expect(await getLLMCache(key)).toBe('original')
            expect(canUndo()).toBe(false)
            expect(changed).toHaveBeenCalledWith(key, 'original')
        } finally {
            unsubscribe()
        }
    })

    it('removes a newly created translation when undo restores a cache miss', async () => {
        const key = 'new-manual-translation'
        await setLLMCache(key, 'manual translation', { undo: true })
        expect(await undoLastAction()).toBe(true)
        expect(await getLLMCache(key)).toBeNull()
        expect(removePersistentKey).toHaveBeenCalledWith(key)
        expect(canUndo()).toBe(false)
    })

    it('keeps the last durable cache value and records no undo for unchanged, invalid or failed edits', async () => {
        const key = 'failed-manual-translation'
        await setLLMCache(key, 'original')
        await setLLMCache(key, 'original', { undo: true })
        await setLLMCache(key, ' ', { undo: true })
        mocks.writePersistentJson.mockRejectedValueOnce(new Error('offline'))
        await expect(setLLMCache(key, 'failed edit', { undo: true })).rejects.toThrow('offline')
        expect(await getLLMCache(key)).toBe('original')
        expect(canUndo()).toBe(false)
    })
})
