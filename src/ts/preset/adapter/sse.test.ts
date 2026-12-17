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

  test('ignores comment lines starting with colon', () => {
    const ev = parseSseEventBlock(': ping\ndata: ok')
    expect(ev).toEqual({ event: undefined, data: 'ok', id: undefined })
  })

  test('returns null for empty or comment-only blocks', () => {
    expect(parseSseEventBlock('')).toBeNull()
    expect(parseSseEventBlock(': heartbeat')).toBeNull()
  })

  test('treats field-with-no-colon as field with empty value', () => {
    const ev = parseSseEventBlock('data')
    expect(ev?.data).toBe('')
  })

  test('ignores unknown fields and retry', () => {
    const ev = parseSseEventBlock('retry: 1000\nxyz: 1\ndata: ok')
    expect(ev?.data).toBe('ok')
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

  test('handles CRLF event boundaries', async () => {
    const events = await parseChunks(['data: one\r\n\r\ndata: two\r\n\r\n'])
    expect(events.map(e => e.data)).toEqual(['one', 'two'])
  })

  test('handles chunks that split an event mid-line', async () => {
    const events = await parseChunks(['data: hel', 'lo\n\n'])
    expect(events).toEqual([{ event: undefined, data: 'hello', id: undefined }])
  })

  test('handles chunks that split the boundary across reads', async () => {
    const events = await parseChunks(['data: a\n', '\ndata: b\n\n'])
    expect(events.map(e => e.data)).toEqual(['a', 'b'])
  })

  test('flushes trailing event without final blank line', async () => {
    const events = await parseChunks(['data: trailing'])
    expect(events).toEqual([{ event: undefined, data: 'trailing', id: undefined }])
  })

  test('handles \\r\\r boundary', async () => {
    const events = await parseChunks(['data: x\r\rdata: y\r\r'])
    expect(events.map(e => e.data)).toEqual(['x', 'y'])
  })

  test('ignores empty boundary-only fragments', async () => {
    const events = await parseChunks(['\n\n', 'data: only\n\n'])
    expect(events.map(e => e.data)).toEqual(['only'])
  })
})
