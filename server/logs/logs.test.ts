import { expect, it } from 'vitest'
import { maskSensitive } from './logs.js'

it('masks credentials in URL queries and keeps the rest of the URL', () => {
  expect(maskSensitive('GET https://api.test/v1?alt=sse&key=abc.123&page=2#top failed')).toBe(
    'GET https://api.test/v1?alt=sse&key=[REDACTED]&page=2#top failed',
  )
  expect(maskSensitive('{"url":"https://api.test/?access_token=abc","keyboard":"a=b"}')).toBe(
    '{"url":"https://api.test/?access_token=[REDACTED]","keyboard":"a=b"}',
  )
  expect(maskSensitive('https://bucket.test/file?X-Amz-Signature=abc&monkeys=3')).toBe(
    'https://bucket.test/file?X-Amz-Signature=[REDACTED]&monkeys=3',
  )
})
