import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translateStackTrace } from './sourcemap'

const mapUrl = 'https://app.example.test/assets/synthetic.js.map'
const sourceMap = {
    version: 3,
    sources: ['src/synthetic.ts'],
    names: ['originalFunction'],
    mappings: 'AAAAA;AACA',
}

describe('translateStackTrace', () => {
    const fetchMock = vi.fn<typeof fetch>()

    beforeEach(() => {
        fetchMock.mockReset()
        vi.stubGlobal('fetch', fetchMock)
    })
    afterEach(() => vi.unstubAllGlobals())

    it('maps named and unnamed frames, preserves unmapped frames, and shares the map fetch', async () => {
        fetchMock.mockResolvedValue(Response.json(sourceMap))
        const unmapped = '    at unknown (https://app.example.test/assets/synthetic.js:3:0)'

        expect(
            await translateStackTrace(`Error: synthetic failure
    at compiled (https://app.example.test/assets/synthetic.js:1:0)
    at compiled (https://app.example.test/assets/synthetic.js:2:0)
${unmapped}`),
        ).toEqual({
            stackTrace: `Error: synthetic failure
    at originalFunction (src/synthetic.ts:1:0)
    at src/synthetic.ts:2:0
${unmapped}`,
            didTranslate: true,
        })
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(mapUrl, expect.any(Object))
    })

    it.each([
        ['missing map', () => new Response(null, { status: 404 })],
        ['unmapped location', () => Response.json({ ...sourceMap, mappings: '' })],
    ] as const)('preserves the original stack for a %s', async (_label, response) => {
        fetchMock.mockResolvedValue(response())
        const stackTrace =
            'Error: synthetic failure\n    at compiled (https://app.example.test/assets/synthetic.js:1:0)'

        expect(await translateStackTrace(stackTrace)).toEqual({ stackTrace, didTranslate: false })
    })

    it('skips fetching when no frame has an HTTP JavaScript source', async () => {
        const stackTrace = 'Error: synthetic failure\n    at originalFunction (webpack-internal://src/synthetic.ts:1:0)'

        expect(await translateStackTrace(stackTrace)).toEqual({ stackTrace, didTranslate: false })
        expect(fetchMock).not.toHaveBeenCalled()
    })
})
