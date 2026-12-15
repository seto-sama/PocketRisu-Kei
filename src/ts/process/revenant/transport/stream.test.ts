import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../workflow/requestStatus', () => ({ observeRevenantWorkflowRequests: vi.fn() }))

vi.mock('./client', () => ({
    createRevenantGenerationAuth: vi.fn(async () => 'auth'),
    getRevenantGenerationMetadata: vi.fn(),
    getRevenantGenerationSyncClientId: vi.fn(() => 'client'),
    requestRevenantJobCancel: vi.fn(async () => {}),
    setRevenantGenerationLocallyObserved: vi.fn(),
    trackRevenantGenerationJob: vi.fn(),
}))

vi.mock('./journalSocket', () => ({
    openRevenantJournalSocket: vi.fn(
        () =>
            new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.close()
                },
            }),
    ),
}))

import { subscribeRecoverableGeneration, fetchViaGenerationJob } from './stream'
import { decodeGenerationRequest, BINARY_MESSAGE_CONTENT_TYPE } from './protocol'
import { openRevenantJournalSocket } from './journalSocket'
import { encodeDecodedChatEvent } from '../../../preset/adapter/decodedEvents'
import type { RecoverableGenerationJob } from '../types'

const deltas = (...texts: string[]) =>
    new TextEncoder().encode(
        texts.map(textDelta => encodeDecodedChatEvent({ type: 'delta', delta: { textDelta } })).join(''),
    )

const job: RecoverableGenerationJob = {
    jobId: 'job-1',
    chatId: 'message-1',
    status: 'generating',
    createdAt: 1,
    updatedAt: 2,
}

describe('generation job registration', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('posts metadata and exact binary body, then observes the created job', async () => {
        const fetchMock = vi.fn(async () => new Response(JSON.stringify({ jobId: 'created', createdAt: 123 })))
        vi.stubGlobal('fetch', fetchMock)
        vi.mocked(openRevenantJournalSocket).mockImplementationOnce(options => {
            queueMicrotask(() => options.onHeaders?.(200, { 'content-type': 'application/json' }))
            return new ReadableStream({
                start(controller) {
                    controller.close()
                },
            })
        })
        const body = Uint8Array.of(0, 128, 255, 0xea, 0xb0)
        const response = await fetchViaGenerationJob('https://provider.example', {
            method: 'POST',
            headers: { authorization: 'test-key' },
            body,
            generationRequest: { job: { jobType: 'otherAx', chatId: 'request' } },
        })
        expect(response.status).toBe(200)
        const [url, init] = vi.mocked(fetch).mock.calls[0]
        expect(url).toBe('/api/generation/kometes')
        expect(init?.headers['Content-Type']).toBe(BINARY_MESSAGE_CONTENT_TYPE)
        expect(decodeGenerationRequest(init?.body as Uint8Array)).toMatchObject({
            url: 'https://provider.example',
            method: 'POST',
            headers: { authorization: 'test-key' },
            body,
            jobType: 'otherAx',
        })
        expect(vi.mocked(openRevenantJournalSocket).mock.calls.at(-1)?.[0].jobId).toBe('created')
    })
})

describe('subscribeRecoverableGeneration', () => {
    const snapshotWith = (snapshot: Uint8Array) =>
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(snapshot as BodyInit, {
                        status: 200,
                        headers: { 'x-risu-journal-offset': String(snapshot.length) },
                    }),
            ),
        )

    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it('coalesces a replayed snapshot and flushes the latest projection before done', async () => {
        vi.useFakeTimers()
        snapshotWith(deltas('a', 'b', 'c'))
        const onContent = vi.fn()
        const onProgress = vi.fn()
        const onDone = vi.fn()
        const onProviderStarted = vi.fn()

        subscribeRecoverableGeneration(job, { onContent, onProgress, onDone, onProviderStarted })
        await vi.advanceTimersByTimeAsync(0)
        const socketOptions = vi.mocked(openRevenantJournalSocket).mock.calls.at(-1)![0]
        expect(socketOptions).toMatchObject({ format: 'events', initialOffset: deltas('a', 'b', 'c').length })
        socketOptions.onProviderStarted?.(123)
        expect(onProviderStarted).toHaveBeenCalledWith(123)

        expect(onContent.mock.calls.map(call => call[0])).toEqual(['abc'])
        expect(onProgress.mock.calls.map(call => call[0].response)).toEqual(['abc'])
        expect(onDone).toHaveBeenCalledOnce()
        expect(onContent.mock.invocationCallOrder.at(-1)).toBeLessThan(onDone.mock.invocationCallOrder[0])
        expect(vi.getTimerCount()).toBe(0)
    })

    it('joins an event line split between the snapshot and the live tail', async () => {
        const journal = deltas('a', 'b', '가', 'd')
        // Cut inside the multibyte character of the third event.
        const cut = journal.indexOf(0xea) + 1
        snapshotWith(journal.subarray(0, cut))
        vi.mocked(openRevenantJournalSocket).mockImplementationOnce(
            () =>
                new ReadableStream({
                    start(controller) {
                        controller.enqueue(journal.subarray(cut))
                        controller.close()
                    },
                }),
        )
        const onContent = vi.fn()
        const onProgress = vi.fn()
        const onDone = vi.fn()

        subscribeRecoverableGeneration(job, { onContent, onProgress, onDone })
        await expect.poll(() => onDone).toHaveBeenCalledOnce()

        const contents = onContent.mock.calls.map(call => call[0])
        expect(contents[0]).toBe('ab')
        expect(contents.at(-1)).toBe('ab가d')
        expect(onProgress.mock.calls.map(([progress]) => progress.response)).toEqual(contents)
    })

    it('reports a throwing handler without waiting for the live stream to end', async () => {
        snapshotWith(deltas('a'))
        vi.mocked(openRevenantJournalSocket).mockImplementationOnce(() => new ReadableStream())
        const failure = new Error('render failed')
        const onError = vi.fn()
        const onDone = vi.fn()

        subscribeRecoverableGeneration(job, {
            onContent: () => {
                throw failure
            },
            onDone,
            onError,
        })
        await expect.poll(() => onError).toHaveBeenCalledOnce()

        expect(onError).toHaveBeenCalledWith(failure)
        expect(onDone).not.toHaveBeenCalled()
    })
})
