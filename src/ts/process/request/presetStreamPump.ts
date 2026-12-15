import type { AdapterChatStreamDelta } from 'src/ts/preset/adapter'
import { formatAdapterReasoning } from 'src/ts/preset/adapter/decodedEvents'
import { sleep } from '../../sleep'

// Only the newest snapshot renders; the first delta and the tail skip the throttle.
const SNAPSHOT_INTERVAL_MS = 50

// A room switch releases the local reader while the server job continues.
export const DETACH_STREAM = 'detach-chat-observer'

interface PresetSnapshotStreamHooks {
    onError?: (err: unknown) => void
    onDelta?: (delta: AdapterChatStreamDelta, detachedText?: { thinking: string; response: string }) => void
    onFinish?: (outcome: 'done' | 'failed' | 'cancelled', lastUsage?: AdapterChatStreamDelta['usage']) => void
}

export interface RetryingSnapshotStreamOptions<T> {
    createAttempt: () => ReadableStream<T>
    startsResponse?: (chunk: T) => boolean
    /** Return the delay before the next attempt, or null to surface the error. */
    retryDelayMs: (error: unknown) => number | null
    onRetry?: (error: unknown) => void
    onFinalError?: (error: unknown) => void
}

// Retry only before response content starts, so a partial answer is never replayed.
export function createRetryingSnapshotStream<T>(options: RetryingSnapshotStreamOptions<T>): ReadableStream<T> {
    let cancelled = false
    let responseStarted = false
    let activeReader: ReadableStreamDefaultReader<T> | undefined

    return new ReadableStream<T>({
        async start(controller) {
            while (!cancelled) {
                try {
                    activeReader = options.createAttempt().getReader()
                    while (!cancelled) {
                        const next = await activeReader.read()
                        if (cancelled) return
                        if (next.done) {
                            controller.close()
                            return
                        }
                        if (options.startsResponse?.(next.value) ?? true) {
                            responseStarted = true
                        }
                        controller.enqueue(next.value)
                    }
                } catch (error) {
                    if (cancelled) return
                    const delayMs = responseStarted ? null : options.retryDelayMs(error)
                    if (delayMs === null) {
                        options.onFinalError?.(error)
                        controller.error(error)
                        return
                    }
                    options.onRetry?.(error)
                    if (delayMs > 0) {
                        await sleep(delayMs)
                    }
                } finally {
                    activeReader?.releaseLock()
                    activeReader = undefined
                }
            }
        },
        cancel(reason) {
            cancelled = true
            return activeReader?.cancel(reason)
        },
    })
}

export function presetSnapshotStream(
    gen: AsyncGenerator<AdapterChatStreamDelta, void, void>,
    { onError, onDelta, onFinish }: PresetSnapshotStreamHooks = {},
): ReadableStream<Record<string, string>> {
    let cancelled = false
    let detached = false
    let trailing: ReturnType<typeof setTimeout> | undefined
    let lastUsage: AdapterChatStreamDelta['usage'] | undefined
    return new ReadableStream({
        cancel(reason) {
            clearTimeout(trailing)
            if (reason === DETACH_STREAM) {
                detached = true
                return
            }
            cancelled = true
            onFinish?.('cancelled', lastUsage)
        },
        async start(controller) {
            let fullText = ''
            let reasoningText = ''
            let lastFlushAt = -Infinity
            const flush = () => {
                clearTimeout(trailing)
                trailing = undefined
                lastFlushAt = Date.now()
                // Prefixed as in the non-streaming path so reasoning never merges into the saved answer.
                const reasoning = reasoningText ? formatAdapterReasoning([{ text: reasoningText }]) : ''
                controller.enqueue({ '0': reasoning + fullText })
            }
            try {
                for await (const delta of gen) {
                    if (cancelled) return
                    if (delta.usage) lastUsage = delta.usage
                    if (delta.reasoningDelta) reasoningText += delta.reasoningDelta
                    fullText += delta.textDelta
                    if (detached) {
                        // Recovery can observe the same job, so report totals instead of appending twice.
                        onDelta?.(delta, { thinking: reasoningText, response: fullText })
                        continue
                    }
                    onDelta?.(delta)
                    const wait = lastFlushAt + SNAPSHOT_INTERVAL_MS - Date.now()
                    if (wait <= 0) flush()
                    else trailing ??= setTimeout(flush, wait)
                }
                if (cancelled) return
                if (!detached) {
                    if (trailing !== undefined) flush()
                    controller.close()
                }
                onFinish?.('done', lastUsage)
            } catch (err) {
                clearTimeout(trailing)
                if (cancelled) return
                onError?.(err)
                if (!detached) controller.error(err)
                onFinish?.('failed', lastUsage)
            }
        },
    })
}

// Yield as long as the consumer's last render took; otherwise each per-token network
// task triggers a re-render and the display falls behind a finished server.
const MIN_YIELD_MS = 4
const MAX_YIELD_MS = 1000
const LATE_TIMER_MS = 16

type SourceEnd = { failed: false } | { failed: true; error: unknown }

export function paceSnapshotStream<T>(source: ReadableStream<T>): ReadableStream<T> {
    const reader = source.getReader()
    let latest: { value: T } | undefined
    let ended: SourceEnd | undefined
    let onChunk: (() => void) | undefined
    let onEnd: (() => void) | undefined
    let deliveredAt: number | undefined

    void (async () => {
        try {
            while (true) {
                const next = await reader.read()
                if (next.done) break
                latest = { value: next.value }
                onChunk?.()
            }
            ended = { failed: false }
        } catch (error) {
            ended = { failed: true, error }
        }
        onChunk?.()
        onEnd?.()
    })()

    const sleep = (ms: number) =>
        new Promise<void>(resolve => {
            const finish = () => {
                clearTimeout(timer)
                onEnd = undefined
                resolve()
            }
            const timer = setTimeout(finish, ms)
            onEnd = finish
        })

    const yieldMainThread = async (consumerBusyMs: number) => {
        const deadline = Date.now() + MAX_YIELD_MS
        let wait = Math.min(Math.max(consumerBusyMs, MIN_YIELD_MS), MAX_YIELD_MS)
        while (wait > 0 && !ended) {
            const due = Date.now() + wait
            await sleep(wait)
            const late = Date.now() - due
            wait = late > LATE_TIMER_MS ? Math.min(late, deadline - Date.now()) : 0
        }
    }

    return new ReadableStream<T>(
        {
            async pull(controller) {
                if (deliveredAt !== undefined) await yieldMainThread(Date.now() - deliveredAt)
                while (!latest && !ended) {
                    await new Promise<void>(resolve => {
                        onChunk = resolve
                    })
                }
                onChunk = undefined
                if (latest) {
                    controller.enqueue(latest.value)
                    latest = undefined
                    deliveredAt = Date.now()
                } else if (ended?.failed) controller.error(ended.error)
                else controller.close()
            },
            cancel(reason) {
                return reader.cancel(reason)
            },
        },
        { highWaterMark: 0 },
    )
}
