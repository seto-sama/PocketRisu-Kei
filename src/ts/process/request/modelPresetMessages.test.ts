import { describe, expect, test } from 'vitest'
import { expandAdapterMessages, toAdapterMessage, type DecodeToolCall } from './modelPresetMessages'
import type { OpenAIChat } from '../index.svelte'

// Mirrors encodeToolCall/decodeToolCall without the mcp → database import graph.
function makeDecoder(records: Record<string, { name: string; arg: unknown; text: string }>): DecodeToolCall {
  return async (marker: string) => {
    const id = marker
      .replace(/^<tool_call>/, '')
      .replace(/<\/tool_call>$/, '')
      .trim()
    const rec = records[id]
    if (!rec) return undefined
    return { call: { id, name: rec.name, arg: rec.arg }, response: [{ type: 'text', text: rec.text }] }
  }
}

describe('expandAdapterMessages', () => {
  test('restores a persisted <tool_call> marker into assistant{toolCalls} + tool{result}', async () => {
    const decode = makeDecoder({ 'call-1': { name: 'search', arg: { q: 'x' }, text: 'found it' } })
    const formated: OpenAIChat[] = [
      { role: 'user', content: 'find x' },
      { role: 'assistant', content: 'sure<tool_call>call-1</tool_call>' },
    ]
    const out = await expandAdapterMessages(formated, decode)
    expect(out).toEqual([
      { role: 'user', content: 'find x' },
      {
        role: 'assistant',
        content: 'sure',
        toolCalls: [{ id: 'call-1', name: 'search', arguments: '{"q":"x"}' }],
      },
      { role: 'tool', content: 'found it', toolCallId: 'call-1', name: 'search' },
    ])
  })

  test('keeps marker-like text in non-assistant turns literal', async () => {
    const out = await expandAdapterMessages(
      [
        { role: 'user', content: 'has <tool_call>x</tool_call> but is user' },
        { role: 'assistant', content: 'no marker here' },
      ],
      makeDecoder({ x: { name: 'ignored', arg: {}, text: 'ignored' } }),
    )
    expect(out).toEqual([
      { role: 'user', content: 'has <tool_call>x</tool_call> but is user' },
      { role: 'assistant', content: 'no marker here' },
    ])
  })
})

describe('image extraction', () => {
  const imageMsg: OpenAIChat[] = [
    {
      role: 'user',
      content: 'what is this',
      multimodals: [{ type: 'image', base64: 'data:image/jpeg;base64,QUJD' }],
    },
  ]

  test('includeImages=true parses the data URL into raw base64 + mime', async () => {
    const out = await expandAdapterMessages(imageMsg, makeDecoder({}), true)
    expect(out[0]).toEqual({
      role: 'user',
      content: 'what is this',
      images: [{ kind: 'image', base64: 'QUJD', mime: 'image/jpeg' }],
    })
  })

  test('restores enabled audio and video attachments with raw base64 and mime', () => {
    const msg: OpenAIChat = {
      role: 'user',
      content: 'media',
      multimodals: [
        { type: 'audio', base64: 'data:audio/wav;base64,AA' },
        { type: 'video', base64: 'data:video/mp4;base64,VV' },
      ],
    }
    expect(toAdapterMessage(msg, false, false, true, true).media).toEqual([
      { kind: 'audio', base64: 'AA', mime: 'audio/wav' },
      { kind: 'video', base64: 'VV', mime: 'video/mp4' },
    ])
  })
})

describe('cachePoint preservation', () => {
  test('tool-call expansion lands the cachePoint on the LAST expanded message', async () => {
    const decode = makeDecoder({ 'call-1': { name: 'search', arg: { q: 'x' }, text: 'found it' } })
    const formated: OpenAIChat[] = [
      { role: 'user', content: 'find x', cachePoint: true },
      { role: 'assistant', content: 'sure<tool_call>call-1</tool_call>done', cachePoint: true },
    ]
    const out = await expandAdapterMessages(formated, decode)
    expect(out.map(m => m.cachePoint)).toEqual([true, undefined, undefined, true])
  })
})

describe('toAdapterMessage / toolResponseText', () => {
  test('restores saved thoughts and falls back to think tags only when requested', () => {
    const source: OpenAIChat = {
      role: 'assistant',
      content: '<think>tagged thought</think>Answer: ',
      thoughts: ['saved thought'],
    }
    expect(toAdapterMessage(source)).toEqual({
      role: 'assistant',
      content: '<think>tagged thought</think>Answer: ',
    })
    expect(toAdapterMessage(source, false, true)).toEqual({
      role: 'assistant',
      content: 'Answer: ',
      reasoning: [{ text: 'saved thought' }, { text: 'tagged thought' }],
    })
  })

  test('restores reasoning only from the final assistant prefill', async () => {
    const out = await expandAdapterMessages(
      [
        {
          role: 'assistant',
          content: '<think>old thought</think>Old answer',
          thoughts: ['old saved thought'],
        },
        { role: 'user', content: 'Continue' },
        {
          role: 'assistant',
          content: '<think>prefill thought</think>Answer: ',
        },
      ],
      makeDecoder({}),
      false,
      true,
    )
    expect(out[0]).toEqual({
      role: 'assistant',
      content: '<think>old thought</think>Old answer',
    })
    expect(out[2]).toEqual({
      role: 'assistant',
      content: 'Answer: ',
      reasoning: [{ text: 'prefill thought' }],
    })
  })
})
