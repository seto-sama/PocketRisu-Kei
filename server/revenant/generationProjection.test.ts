import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  createProviderResultProjection,
  openGenerationEventJournal,
  projectGenerationJournal,
} from './generationProjection.js'

describe('generation normalized projection', () => {
  const openAi = (stream: boolean, reasoning?: { includeNative: boolean; thinkTagFallback: boolean }) => ({
    adapterKind: 'openai-compatible',
    responseDecoder: { adapterKind: 'openai-compatible', stream, ...(reasoning ? { reasoning } : {}) },
    responseStatus: 200,
  })

  it('projects an OpenAI-compatible JSON journal with the shared adapter parser', async () => {
    const journal = Buffer.from(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'summary' } }],
      }),
    )
    const rebuilt = await projectGenerationJournal(openAi(false), journal)
    expect(rebuilt?.projection).toEqual({
      schemaVersion: 1,
      source: 'server',
      adapterKind: 'openai-compatible',
      content: 'summary',
      journalBytes: journal.length,
    })
    expect(
      rebuilt?.events
        .toString()
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line)),
    ).toEqual([{ type: 'response', response: expect.objectContaining({ text: 'summary' }) }])
  })

  it('projects a streaming journal with the decoder options the adapter sent', async () => {
    const rebuilt = await projectGenerationJournal(
      openAi(true, { includeNative: false, thinkTagFallback: true }),
      Buffer.from(
        [
          'data: {"choices":[{"delta":{"content":"<think>plan</think>sum","reasoning_content":"hidden"}}]}',
          '',
          'data: {"choices":[{"delta":{"content":"mary"}}]}',
          '',
          'data: [DONE]',
          '',
        ].join('\n'),
      ),
    )
    expect(rebuilt?.projection.content).toBe('<Thoughts>\nplan\n</Thoughts>\n\nsummary')
  })

  const reply = 'Hello'
  const openAiChunk = { choices: [{ delta: { content: reply } }] }
  const geminiBody = { candidates: [{ content: { parts: [{ text: reply }] }, finishReason: 'STOP' }] }
  it.each([
    ['google-gemini', false, ': waiting\n\n', [geminiBody]],
    ['google-gemini', true, '', geminiBody],
    ['openai-compatible', false, '', [openAiChunk]],
    ['openai-compatible', true, '', { choices: [{ message: { content: reply } }] }],
    [
      'openai-compatible',
      true,
      '',
      [
        { type: 'message_start', message: { usage: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: reply } },
      ],
    ],
    ['openai-compatible', false, '', { type: 'message', content: [{ type: 'text', text: reply }] }],
    ['openai-compatible', true, '', [{ type: 'response.output_text.delta', delta: reply }]],
  ])('decodes the actual response when guessed as %s (streaming=%s)', async (adapterKind, stream, prefix, body) => {
    const journal = Array.isArray(body)
      ? prefix + body.map(event => `event: ${event.type ?? 'message'}\ndata: ${JSON.stringify(event)}\n\n`).join('')
      : JSON.stringify(body, null, 2)
    const rebuilt = await projectGenerationJournal(
      { responseStatus: 200, responseDecoder: { adapterKind, stream, inferred: true } },
      Buffer.from(journal),
    )
    expect(rebuilt?.projection.content).toBe(reply)
  })

  it.each([true, false])('rejects a guessed response that no decoder understands (streaming=%s)', async stream => {
    await expect(
      projectGenerationJournal(
        { responseStatus: 200, responseDecoder: { adapterKind: 'openai-compatible', stream, inferred: true } },
        Buffer.from('<html></html>'),
      ),
    ).rejects.toThrow()
  })

  it.each([false, true])('waits for processed provider output on a tool-call turn (streaming=%s)', async streaming => {
    const turn = {
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call-1',
                type: 'function',
                function: { name: 'reply', arguments: '{"text":"Synthetic reply"}' },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }
    const journal = Buffer.from(
      streaming
        ? `data: ${JSON.stringify({ choices: [{ delta: turn.choices[0].message }] })}\n\n` +
            'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n'
        : JSON.stringify(turn),
    )
    const job = openAi(streaming)
    const projection = (await projectGenerationJournal(job, journal))?.projection
    expect(projection).toMatchObject({ content: '', awaitingProviderResult: true })
    expect(createProviderResultProjection({ ...job, projection }, 'Processed reply')).toMatchObject({
      source: 'provider',
      content: 'Processed reply',
      journalBytes: journal.length,
    })
    const followup = (
      await projectGenerationJournal(
        { ...openAi(false), projection },
        Buffer.from(
          JSON.stringify({
            choices: [{ message: { content: 'Raw follow-up' }, finish_reason: 'stop' }],
          }),
        ),
      )
    )?.projection
    expect(followup).toMatchObject({ content: 'Raw follow-up', awaitingProviderResult: true })
  })

  it('waits for the processed result of a completed Responses function call', async () => {
    const item = {
      type: 'function_call',
      call_id: 'call-1',
      name: 'format_reply',
      arguments: '{"text":"Generated reply"}',
    }
    const events = [
      { type: 'response.output_item.added', item: { ...item, arguments: '' } },
      { type: 'response.function_call_arguments.delta', delta: item.arguments },
      { type: 'response.output_item.done', item },
      { type: 'response.completed', response: { status: 'completed', output: [item] } },
    ]
    const rebuilt = await projectGenerationJournal(
      {
        adapterKind: 'openai-responses',
        responseStatus: 200,
        responseDecoder: { adapterKind: 'openai-responses', stream: true },
      },
      Buffer.from(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')),
    )
    expect(rebuilt?.projection).toMatchObject({ content: '', awaitingProviderResult: true })
  })

  it('waits for the result of an accepted Anthropic batch', async () => {
    const rebuilt = await projectGenerationJournal(
      {
        responseStatus: 200,
        responseDecoder: { adapterKind: 'anthropic-messages', stream: false, batch: true },
      },
      Buffer.from('{"id":"batch-1","processing_status":"in_progress"}'),
    )
    expect(rebuilt?.projection).toMatchObject({ content: '', awaitingProviderResult: true })
  })

  it.each(['interrupted', 'cancelled'])(
    'keeps a %s journal recoverable up to its last complete event',
    async status => {
      const rebuilt = await projectGenerationJournal(
        { ...openAi(true), status },
        Buffer.from(['data: {"choices":[{"delta":{"content":"partial"}}]}', '', 'data: {"choices":['].join('\n')),
      )
      expect(rebuilt?.projection.content).toBe('partial')
    },
  )

  it('rejects provider error responses instead of projecting an error body', async () => {
    await expect(
      projectGenerationJournal({ ...openAi(false), responseStatus: 429 }, Buffer.from('{"error":"rate limited"}')),
    ).rejects.toThrow('HTTP 429')
  })

  it.each([
    openAi(true),
    { responseStatus: 200, responseDecoder: { adapterKind: 'google-gemini', stream: false, inferred: true } },
  ])('writes decoded events while provider bytes are still arriving', async job => {
    const writer = new PassThrough()
    const journal = openGenerationEventJournal(
      { ...job, jobId: 'job-1', workflowId: 'workflow-1' },
      { journalStore: { openWriter: () => writer }, onWritten: () => {} },
    )
    const first = Buffer.from('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n')
    const second = Buffer.from('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n')
    const readable = once(writer, 'readable')
    journal.push(first)
    await readable
    expect(JSON.parse(writer.read().toString()).delta.textDelta).toBe('Hel')
    journal.push(second)
    const projection = await journal.finish(false)
    expect(JSON.parse(writer.read().toString()).delta.textDelta).toBe('lo')
    expect(projection).toMatchObject({ content: 'Hello', journalBytes: first.length + second.length })
  })
})
