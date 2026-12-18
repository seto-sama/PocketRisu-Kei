import { describe, expect, it } from 'vitest'
import { formatRequestBody, formatResponseBody } from './requestLogFormat'

describe('formatRequestBody', () => {
  it('pretty-prints nested JSON and displays decoded newlines', () => {
    const body = '{"messages":[{"role":"user","content":"First\\n\\nSecond"}],"literal":"\\\\n"}'
    const formatted = formatRequestBody(body)
    expect(formatted).toContain('"messages": [')
    expect(formatted).toContain('"content": |\n        First\n        \n        Second')
    expect(formatted).toContain('"literal": |\n    \\n')
  })
})

describe('formatResponseBody', () => {
  it('formats plain JSON responses and displays nested text without JSON escapes', () => {
    const formatted = formatResponseBody({
      response: '{"candidates":[{"content":{"role":"model","parts":[{"text":"First\\n\\nA \\"quoted\\" line"}]}}]}',
      url: 'https://example.test/generate',
      body: '{}',
    })
    expect(formatted).toContain('"candidates": [')
    expect(formatted).toContain('"text": |')
    expect(formatted).toContain('First\n')
    expect(formatted).toContain('A "quoted" line')
    expect(formatted).not.toContain('\\"quoted\\"')
    expect(formatted).not.toContain('First\\n')
  })
})
