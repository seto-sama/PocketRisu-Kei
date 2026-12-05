export const DEFAULT_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

export function createRequestTimeoutSignal(signal, timeoutMs) {
    if (!timeoutMs || timeoutMs <= 0) return { signal, cleanup() {} };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort(signal.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    return {
        signal: controller.signal,
        cleanup() {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
        },
    };
}

export function requestIdleTimeoutMs(requestTimeoutMs) {
    return Math.max(DEFAULT_REQUEST_TIMEOUT_MS,
        Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0 ? requestTimeoutMs : 0);
}

/**
 * Consumer backpressure is not upstream inactivity; time only pending reads.
 * @param {(signal: AbortSignal) => Promise<Response>} request
 * @param {{signal?: AbortSignal | null, firstResponseTimeoutMs?: number, idleTimeoutMs?: number}} options
 * @returns {Promise<Response>}
 */
export async function fetchWithRequestTimeout(request, options = {}) {
    const controller = new AbortController();
    // Caller cancellation must reach the body even without an idle limit.
    const signal = options.signal
        ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;

    async function waitFor(operation, timeoutMs, phase) {
        signal.throwIfAborted();
        let timer;
        let onAbort;
        const aborted = new Promise((_, reject) => {
            onAbort = () => reject(signal.reason);
            signal.addEventListener('abort', onAbort, { once: true });
            if (timeoutMs > 0) {
                timer = setTimeout(() => controller.abort(new DOMException(
                    `Request ${phase} timed out after ${timeoutMs}ms without data`, 'TimeoutError',
                )), timeoutMs);
            }
        });
        try {
            return await Promise.race([operation(), aborted]);
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
        }
    }

    const response = await waitFor(async () => {
        const received = await request(signal);
        // Auth preflight and custom fetch may ignore abort, leaving an unread connection.
        if (signal.aborted) {
            await received.body?.cancel(signal.reason).catch(() => {});
            throw signal.reason;
        }
        return received;
    }, options.firstResponseTimeoutMs ?? options.idleTimeoutMs, 'first response');

    if (!options.idleTimeoutMs || !response.body) return response;
    const reader = response.body.getReader();
    const body = new ReadableStream({
        async pull(output) {
            try {
                const { done, value } = await waitFor(() => reader.read(), options.idleTimeoutMs, 'stream read');
                if (done) {
                    reader.releaseLock();
                    output.close();
                } else output.enqueue(value);
            } catch (error) {
                output.error(error);
                void reader.cancel(error).catch(() => {});
            }
        },
        cancel(reason) {
            controller.abort(reason);
            return reader.cancel(reason);
        },
    }, { highWaterMark: 0 });
    const wrapped = new Response(body, {
        status: response.status, statusText: response.statusText, headers: response.headers,
    });
    // Response's constructor omits redirect/CORS metadata exposed to plugins.
    for (const key of ['url', 'redirected', 'type']) {
        Object.defineProperty(wrapped, key, { value: response[key] });
    }
    return wrapped;
}
