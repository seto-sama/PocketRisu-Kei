import { describe, expect, test, vi } from 'vitest'
import { runToolLoop, type ToolLoopDeps } from './toolLoop'
import type { AdapterChatMessage, AdapterChatResponse, AdapterToolCall } from './types'

function res(text: string, toolCalls?: AdapterToolCall[]): AdapterChatResponse {
    return { text, toolCalls }
}

function call(id: string, name: string, args = '{}'): AdapterToolCall {
    return { id, name, arguments: args }
}

function scriptedSend(responses: AdapterChatResponse[]) {
    const seen: AdapterChatMessage[][] = []
    const send = vi.fn(async (messages: AdapterChatMessage[]) => {
        seen.push(messages.map((m) => ({ ...m })))
        const next = responses.shift()
        if (!next) throw new Error('send called more times than scripted')
        return next
    })
    return { send, seen }
}

const initial: AdapterChatMessage[] = [{ role: 'user', content: 'hi' }]

describe('runToolLoop', () => {
    test('returns text directly when the model requests no tools', async () => {
        const { send } = scriptedSend([res('just text')])
        const executeTool = vi.fn()
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
        expect(out).toBe('just text')
        expect(executeTool).not.toHaveBeenCalled()
    })

    test('executes a tool call then re-requests with the result appended', async () => {
        const search = call('c1', 'search', '{"q":"x"}')
        const messages = structuredClone(initial)
        const { send, seen } = scriptedSend([
            res('let me check', [{ ...search }]),
            res('here is the answer'),
        ])
        const executeTool: ToolLoopDeps['executeTool'] = vi.fn(async (c) => ({
            text: `result for ${c.name}`,
        }))
        const out = await runToolLoop(messages, { send, executeTool, maxSteps: 8 })

        expect(out).toBe('let me check\n\nhere is the answer')
        expect(messages).toEqual(initial)
        expect(executeTool).toHaveBeenCalledExactlyOnceWith(search)
        expect(seen[1]).toMatchObject([
            ...initial,
            { role: 'assistant', toolCalls: [search] },
            { role: 'tool', toolCallId: 'c1', name: 'search', content: 'result for search' },
        ])
    })

    test('handles parallel tool calls in a single step (ordered results)', async () => {
        const { send, seen } = scriptedSend([
            res('', [call('a', 'alpha'), call('b', 'beta')]),
            res('done'),
        ])
        const executeTool: ToolLoopDeps['executeTool'] = vi.fn(async (c) => ({ text: `R:${c.name}` }))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })

        expect(out).toBe('done')
        expect(executeTool).toHaveBeenCalledTimes(2)
        const convo = seen[1]
        expect(convo[1]).toMatchObject({
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'a' }, { id: 'b' }],
        })
        expect(convo[2]).toMatchObject({ role: 'tool', toolCallId: 'a', content: 'R:alpha' })
        expect(convo[3]).toMatchObject({ role: 'tool', toolCallId: 'b', content: 'R:beta' })
    })

    test('appends encoded markers in turn order when executeTool persists them', async () => {
        const marker = '<tool_call>persisted-id</tool_call>'
        const { send } = scriptedSend([
            res('think', [call('c1', 'search')]),
            res('answer'),
        ])
        const executeTool: ToolLoopDeps['executeTool'] = vi.fn(async () => ({
            text: 'tool out',
            encoded: marker,
        }))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
        expect(out.split('\n\n')).toEqual(['think', marker, 'answer'])
    })

    test('stops with a marker when the step cap is reached', async () => {
        const { send } = scriptedSend(['first', 'second', 'third'].map(id => res(id, [call(id, 'loop')])))
        const executeTool = vi.fn<ToolLoopDeps['executeTool']>(async () => ({ text: 'x' }))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 2 })

        expect(executeTool.mock.calls.map(([tool]) => tool.id)).toEqual(['first', 'second'])
        expect(out).toContain('third')
        expect(out).toContain('[ModelPreset: maximum tool steps (2) reached]')
    })

    test('surfaces tool error text (missing tool / bad JSON / failure) as the result', async () => {
        const { send, seen } = scriptedSend([
            res('', [call('c1', 'ghost')]),
            res('ok'),
        ])
        const executeTool: ToolLoopDeps['executeTool'] = vi.fn(async () => ({
            text: 'No tool found with name: ghost',
        }))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
        expect(out).toBe('ok')
        expect(seen[1][2]).toMatchObject({ role: 'tool', content: 'No tool found with name: ghost' })
    })

    test('returns partial result on follow-up failure after tools ran (no outer re-run)', async () => {
        // Throwing would let the outer retry loop replay an already executed tool.
        const executeTool = vi.fn(async () => ({ text: 'r' }))
        const send = vi.fn()
            .mockResolvedValueOnce(res('first', [call('c1', 'x')]))
            .mockRejectedValueOnce(new Error('network down'))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
        expect(out).toContain('first')
        expect(out).toContain('follow-up request failed')
        expect(executeTool).toHaveBeenCalledTimes(1)
    })

    test('returns partial (no throw) when executeTool fails after a side effect', async () => {
        // A later failure must not make the outer retry replay this executed tool.
        const { send } = scriptedSend([
            res('before', [call('c1', 'writer')]),
            res('after'),
        ])
        const executeTool = vi.fn().mockRejectedValueOnce(new Error('encode died'))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
        expect(out).toContain('before')
        expect(out).toContain('tool execution failed')
        expect(executeTool).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledTimes(1)
    })

    test('rethrows a first-send failure (nothing executed yet, safe to retry)', async () => {
        const executeTool = vi.fn()
        const send = vi.fn().mockRejectedValueOnce(new Error('boom'))
        await expect(
            runToolLoop(initial, { send, executeTool, maxSteps: 8 }),
        ).rejects.toThrow('boom')
        expect(executeTool).not.toHaveBeenCalled()
    })

    test('stops launching tools mid-batch once aborted (no further side effects)', async () => {
        const controller = new AbortController()
        const { send } = scriptedSend([
            res('', [call('a', 'writerA'), call('b', 'writerB')]),
            res('should-not-reach'),
        ])
        const executeTool = vi.fn(async () => {
            controller.abort()
            return { text: 'ok' }
        })
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8, abortSignal: controller.signal })
        expect(executeTool).toHaveBeenCalledExactlyOnceWith(call('a', 'writerA'))
        expect(out).toContain('aborted before completing tool calls')
        expect(send).toHaveBeenCalledTimes(1)
    })

    test('launches no tools when already aborted before the batch', async () => {
        const controller = new AbortController()
        controller.abort()
        const { send } = scriptedSend([res('text', [call('a', 'writer')])])
        const executeTool = vi.fn(async () => ({ text: 'ok' }))
        const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8, abortSignal: controller.signal })
        expect(executeTool).not.toHaveBeenCalled()
        expect(out).toContain('aborted before completing tool calls')
    })

    test('formatReasoning is prepended to each turn segment when provided', async () => {
        const withReasoning: AdapterChatResponse = { text: 'visible', reasoning: [{ text: 'chain' }] }
        const { send } = scriptedSend([withReasoning])
        const out = await runToolLoop(initial, {
            send,
            executeTool: vi.fn(),
            maxSteps: 8,
            formatReasoning: (r) => (r && r.length > 0 ? `<T>${r[0].text}</T>\n` : ''),
        })
        expect(out).toBe('<T>chain</T>\nvisible')
    })

    test('reasoning is ignored in output when no formatReasoning is injected', async () => {
        const withReasoning: AdapterChatResponse = { text: 'visible', reasoning: [{ text: 'chain' }] }
        const { send } = scriptedSend([withReasoning])
        const out = await runToolLoop(initial, { send, executeTool: vi.fn(), maxSteps: 8 })
        expect(out).toBe('visible')
    })
})
