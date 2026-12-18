import { describe, expect, test } from 'vitest'
import { ModelPresetAdapterError } from '../error'
import { makeServiceAccountJson as validJson } from './__testFixtures'
import { parseServiceAccountJson } from './serviceAccount'

describe('parseServiceAccountJson', () => {
  test('parses a valid SA JSON', () => {
    const parsed = parseServiceAccountJson(validJson())
    expect(parsed.type).toBe('service_account')
    expect(parsed.clientEmail).toBe('svc@demo-project.iam.gserviceaccount.com')
    expect(parsed.privateKeyId).toBe('kid-123')
    expect(parsed.tokenUri).toBe('https://oauth2.googleapis.com/token')
    expect(parsed.privateKey.startsWith('-----BEGIN PRIVATE KEY-----')).toBe(true)
  })

  test.each(['', '   ', '{not-json', '"string"', '[1,2,3]', 'null'])('rejects invalid input %j', expectInvalid)
})

function expectInvalid(source: string) {
  try {
    parseServiceAccountJson(source)
  } catch (error) {
    expect(error).toBeInstanceOf(ModelPresetAdapterError)
    expect(error).toMatchObject({ kind: 'invalid-request', retryable: false, fallbackEligible: false })
    return
  }
  expect.fail('Expected invalid service account JSON')
}
