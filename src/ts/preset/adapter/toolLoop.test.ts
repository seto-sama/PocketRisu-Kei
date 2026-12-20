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
    seen.push(messages.map(m => ({ ...m })))
    const next = responses.shift()
    if (!next) throw new Error('send called more times than scripted')
    return next
  })
  return { send, seen }
}

const initial: AdapterChatMessage[] = [{ role: 'user', content: 'hi' }]

describe('runToolLoop', () => {
  test('executes a tool call then re-requests with the result appended', async () => {
    const search = call('c1', 'search', '{"q":"x"}')
    const messages = structuredClone(initial)
    const { send, seen } = scriptedSend([res('let me check', [{ ...search }]), res('here is the answer')])
    const executeTool: ToolLoopDeps['executeTool'] = vi.fn(async c => ({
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

  test('sends tool images in one user message after every result of the step', async () => {
    const { send, seen } = scriptedSend([res('', [call('a', 'view'), call('b', 'view')]), res('done')])
    const image = { kind: 'image', base64: 'AAAA', mime: 'image/png' } as const
    const executeTool: ToolLoopDeps['executeTool'] = async c => ({ text: c.id, images: [{ ...image }] })
    await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
    expect(seen[1].slice(-3)).toMatchObject([
      { role: 'tool', toolCallId: 'a' },
      { role: 'tool', toolCallId: 'b' },
      { role: 'user', images: [image, image] },
    ])
  })

  test('reports the text so far after every round', async () => {
    const { send } = scriptedSend([res('checking', [call('a', 'read')]), res('')])
    const onStep = vi.fn()
    const out = await runToolLoop(initial, { send, executeTool: async () => ({ text: 'r' }), maxSteps: 8, onStep })
    expect(out).toBe('checking')
    expect(onStep.mock.calls).toEqual([['checking']])
  })

  test('handles parallel tool calls in a single step (ordered results)', async () => {
    const { send, seen } = scriptedSend([res('', [call('a', 'alpha'), call('b', 'beta')]), res('done')])
    const executeTool: ToolLoopDeps['executeTool'] = vi.fn(async c => ({ text: `R:${c.name}` }))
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

  test('stops with a marker when the step cap is reached', async () => {
    const { send } = scriptedSend(['first', 'second', 'third'].map(id => res(id, [call(id, 'loop')])))
    const executeTool = vi.fn<ToolLoopDeps['executeTool']>(async () => ({ text: 'x' }))
    const out = await runToolLoop(initial, { send, executeTool, maxSteps: 2 })
    expect(executeTool.mock.calls.map(([tool]) => tool.id)).toEqual(['first', 'second'])
    expect(out).toContain('third')
    expect(out).toContain('[ModelPreset: maximum tool steps (2) reached]')
  })

  test('returns partial result on follow-up failure after tools ran (no outer re-run)', async () => {
    // Throwing would let the outer retry loop replay an already executed tool.
    const executeTool = vi.fn(async () => ({ text: 'r' }))
    const send = vi
      .fn()
      .mockResolvedValueOnce(res('first', [call('c1', 'x')]))
      .mockRejectedValueOnce(new Error('network down'))
    const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8 })
    expect(out).toContain('first')
    expect(out).toContain('follow-up request failed')
    expect(executeTool).toHaveBeenCalledTimes(1)
  })

  test('returns partial (no throw) when executeTool fails after a side effect', async () => {
    // A later failure must not make the outer retry replay this executed tool.
    const { send } = scriptedSend([res('before', [call('c1', 'writer')]), res('after')])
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
    await expect(runToolLoop(initial, { send, executeTool, maxSteps: 8 })).rejects.toThrow('boom')
    expect(executeTool).not.toHaveBeenCalled()
  })

  test('stops launching tools mid-batch once aborted (no further side effects)', async () => {
    const controller = new AbortController()
    const { send } = scriptedSend([res('', [call('a', 'writerA'), call('b', 'writerB')]), res('should-not-reach')])
    const executeTool = vi.fn(async () => {
      controller.abort()
      return { text: 'ok' }
    })
    const out = await runToolLoop(initial, { send, executeTool, maxSteps: 8, abortSignal: controller.signal })
    expect(executeTool).toHaveBeenCalledExactlyOnceWith(call('a', 'writerA'))
    expect(out).toContain('aborted before completing tool calls')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
