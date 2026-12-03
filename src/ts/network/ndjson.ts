import { apiRequestError, localizedApiErrorMessage } from './apiError'

export async function* readNdjson(response: Response): AsyncGenerator<any> {
    if (!response.body) throw new Error('NDJSON response body is unavailable')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let streamEnded = false
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) {
                streamEnded = true
                buffer += decoder.decode()
                break
            }
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''
            for (const line of lines) {
                if (line.trim()) yield JSON.parse(line)
            }
        }
        if (buffer.trim()) yield JSON.parse(buffer)
    } finally {
        if (!streamEnded) await reader.cancel().catch(() => {})
        reader.releaseLock()
    }
}

export async function readProgressiveJson<T>(
    response: Response,
    onUpdate: (data: T) => void,
    failureMessage = 'Failed to load data',
): Promise<void> {
    if (!response.ok) throw await apiRequestError(response, failureMessage)
    for await (const message of readNdjson(response)) {
        if (message.type === 'update') onUpdate(message.data)
        else if (message.type === 'done') return
        else if (message.type === 'error') {
            throw new Error(localizedApiErrorMessage({
                code: message.code,
                message: message.message,
                fallback: failureMessage,
            }))
        }
    }
    throw new Error(failureMessage)
}
