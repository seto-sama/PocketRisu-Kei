import { describe, expect, test } from 'vitest'
import { streamFromChunks } from '../../__testStream'
import type { AdapterStreamEvent } from './types'
import { parseSseEventBlock, parseSseStream } from './sse'

describe('parseSseEventBlock', () => {
  test('parses event/data/id fields with single-space prefix trim', () => {
    const ev = parseSseEventBlock('event: message\ndata: hello\nid: 1')
    expect(ev).toEqual({ event: 'message', data: 'hello', id: '1' })
  })

  test('joins multi-line data with \\n', () => {
    const ev = parseSseEventBlock('data: line1\ndata: line2')
    expect(ev?.data).toBe('line1\nline2')
  })
})

describe('parseSseStream', () => {
  async function parseChunks(chunks: string[]) {
    const encoder = new TextEncoder()
    const stream = streamFromChunks(chunks.map(chunk => encoder.encode(chunk)))
    const events: AdapterStreamEvent[] = []
    for await (const event of parseSseStream(stream)) events.push(event)
    return events
  }

  test('yields events delimited by blank lines (\\n\\n)', async () => {
    const events = await parseChunks(['event: message\ndata: hello\n\n', 'data: world\n\n'])
    expect(events).toEqual([
      { event: 'message', data: 'hello', id: undefined },
      { event: undefined, data: 'world', id: undefined },
    ])
  })

  test('handles chunks that split an event mid-line', async () => {
    const events = await parseChunks(['data: hel', 'lo\n\n'])
    expect(events).toEqual([{ event: undefined, data: 'hello', id: undefined }])
  })

  test('flushes trailing event without final blank line', async () => {
    const events = await parseChunks(['data: trailing'])
    expect(events).toEqual([{ event: undefined, data: 'trailing', id: undefined }])
  })
})
