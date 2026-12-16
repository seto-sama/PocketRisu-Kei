import { describe, expect, it } from 'vitest'
import { apiErrorCodes, localizedApiErrorMessage } from './apiError'
import { readNdjson, readProgressiveJson } from './ndjson'

const encoder = new TextEncoder()

function responseFromChunks(chunks: Uint8Array[]) {
    return new Response(
        new ReadableStream<Uint8Array>({
            start(controller) {
                for (const chunk of chunks) controller.enqueue(chunk)
                controller.close()
            },
        }),
    )
}

describe('NDJSON response helpers', () => {
    it('decodes records when a UTF-8 character is split across chunks', async () => {
        const bytes = encoder.encode(
            `${JSON.stringify({ type: 'update', data: { name: '한글 🌸' } })}\n${JSON.stringify({ type: 'done' })}`,
        )
        const split = bytes.indexOf(0xed) + 1
        const response = responseFromChunks([bytes.subarray(0, split), bytes.subarray(split)])

        const messages = []
        for await (const message of readNdjson(response)) messages.push(message)

        expect(messages).toEqual([{ type: 'update', data: { name: '한글 🌸' } }, { type: 'done' }])
    })

    it('calls each update while the stream is still open', async () => {
        let controller!: ReadableStreamDefaultController<Uint8Array>
        const response = new Response(
            new ReadableStream<Uint8Array>({
                start(value) {
                    controller = value
                },
            }),
        )
        const updates: unknown[] = []
        let finished = false
        const reading = readProgressiveJson(response, data => updates.push(data)).then(() => {
            finished = true
        })

        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'update', data: { filename: 'one.bin' } })}\n`))
        await expect.poll(() => updates).toEqual([{ filename: 'one.bin' }])
        expect(finished).toBe(false)

        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'done' })}\n`))
        controller.close()
        await reading
        expect(updates).toEqual([{ filename: 'one.bin' }])
    })

    it('rejects unsuccessful responses', async () => {
        await expect(readProgressiveJson(new Response('{}', { status: 503 }), () => {})).rejects.toThrow(/^HTTP 503/)
    })

    it('rejects an NDJSON stream that ends without a done record', async () => {
        const response = responseFromChunks([
            encoder.encode(`${JSON.stringify({ type: 'update', data: { filename: 'one.bin' } })}\n`),
        ])

        await expect(readProgressiveJson(response, () => {})).rejects.toThrow('Failed to load data')
    })

    it('localizes error records and cancels the unfinished stream', async () => {
        let canceled = false
        const response = new Response(
            new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(
                        encoder.encode(
                            `${JSON.stringify({
                                type: 'error',
                                code: apiErrorCodes.BACKUP_NOT_FOUND,
                                message: 'backup missing',
                            })}\n`,
                        ),
                    )
                },
                cancel() {
                    canceled = true
                },
            }),
        )
        const expectedMessage = localizedApiErrorMessage({
            code: apiErrorCodes.BACKUP_NOT_FOUND,
            message: 'backup missing',
            fallback: 'Failed to load data',
        })

        await expect(readProgressiveJson(response, () => {})).rejects.toThrow(expectedMessage)
        expect(canceled).toBe(true)
    })
})
