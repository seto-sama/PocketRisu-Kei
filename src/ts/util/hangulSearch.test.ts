import { expect, it } from 'vitest'
import { hangulPattern } from './hangulSearch'

const finds = (query: string, text: string) => hangulPattern(query)?.test(text) ?? false

it.each([
  ['새 채팅', ['ㅅㅊㅌ', 'ㅊㅌ', 'ㅅ', '새', '새 ㅊ', '새 채', '새 챝', '새 채티', '새 채팅']],
  ['달걀', ['달', '닭', '달갸', '달걀']],
  ['검색', ['ㄳ']],
  ['하이파 V3', ['ㅎㅇㅍ v']],
  ['새 (채팅)', ['(ㅊ']],
] as const)('matches %s during Hangul input', (text, queries) => {
  for (const query of queries) expect(finds(query, text), query).toBe(true)
})

it('rejects other text and leaves queries without Hangul alone', () => {
  expect(finds('ㅊㅅ', '새 채팅')).toBe(false)
  expect(finds('채탕', '새 채팅')).toBe(false)
  expect(hangulPattern('new (chat')).toBeNull()
})
