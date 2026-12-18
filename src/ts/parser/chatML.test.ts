import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { parseChatML } from './chatML'

vi.mock(import('./cbsParser'), () => ({
  risuChatParser: (s: string) => s,
}))

const anythingNotToken = fc
  .string({ unit: 'grapheme' })
  .filter(s => !s.includes('<|im_start|>') && !s.includes('<|im_sep|>') && !s.includes('<|im_end|>'))
const anyRole = fc.constantFrom('assistant', 'system', 'user')

test('parses ChatML', () => {
  fc.assert(
    fc.property(
      anyRole,
      anyRole,
      anythingNotToken,
      fc.constantFrom('<|im_sep|>', '\n', ' '),
      (role1, role2, content, sep) => {
        const input = `<|im_start|>${role1}${sep}${content}<|im_end|><|im_start|>${role2}${sep}${content}<|im_end|>`
        const result = parseChatML(input)
        expect(result).toHaveLength(2)
        // Whitespace immediately before an end token belongs to the content.
        expect(result).toEqual([
          {
            role: role1,
            content: content.trimStart(),
            thoughts: [],
          },
          {
            role: role2,
            content: content.trimStart(),
            thoughts: [],
          },
        ])
      },
    ),
  )
})

test('parses consecutive ChatML segments without ending tokens', () => {
  fc.assert(
    fc.property(
      anyRole,
      anyRole,
      anythingNotToken.filter(content => content.trim().length > 0),
      fc.constantFrom('<|im_sep|>', '\n', ' '),
      (role1, role2, content, sep) => {
        const input = `<|im_start|>${role1}${sep}${content}<|im_start|>${role2}${sep}${content}`
        const result = parseChatML(input)
        expect(result).toHaveLength(2)
        // In this case, since there's no <|im_end|>, trimming removes both ends
        expect(result).toEqual([
          {
            role: role1,
            content: content.trim(),
            thoughts: [],
          },
          {
            role: role2,
            content: content.trim(),
            thoughts: [],
          },
        ])
      },
    ),
    { seed: 1735332051, path: '22:0', endOnFailure: true },
  )
})

test('extracts thoughts', () => {
  // FIXME: Empty thoughts leak <Thoughts> tag
  expect(parseChatML('<|im_start|>assistant<|im_sep|><Thoughts></Thoughts> OK')).toEqual([
    {
      role: 'assistant',
      content: '<Thoughts></Thoughts> OK',
      thoughts: [],
    },
  ])
  fc.assert(
    fc.property(
      anythingNotToken.filter(s => s.length > 0),
      anythingNotToken,
      (thoughts, content) => {
        const input = `<|im_start|>assistant<|im_sep|><Thoughts>${thoughts}</Thoughts>${content}<|im_end|>`
        const result = parseChatML(input)
        expect(result).toHaveLength(1)
        expect(result?.[0]).toEqual({
          role: 'assistant',
          content,
          thoughts: [thoughts],
        })
      },
    ),
    { seed: 409853665, path: '6:0', endOnFailure: true },
  )
})
