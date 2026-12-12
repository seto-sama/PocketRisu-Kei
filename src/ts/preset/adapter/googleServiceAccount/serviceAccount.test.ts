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

    test.each([undefined, ''])('defaults optional fields set to %j', value => {
        const parsed = parseServiceAccountJson(validJson({ token_uri: value, private_key_id: value }))
        expect(parsed.tokenUri).toBe('https://oauth2.googleapis.com/token')
        expect(parsed.privateKeyId).toBeUndefined()
    })

    test.each(['', '   ', '{not-json', '"string"', '[1,2,3]', 'null'])('rejects invalid input %j', expectInvalid)

    test.each([
        { type: 'user' },
        { type: undefined },
        { client_email: undefined },
        { client_email: '' },
        { private_key: undefined },
        { private_key: 'plain-text-key' },
        { private_key: '-----BEGIN PRIVATE KEY-----\nabc' },
        { token_uri: 'https://attacker.test/token' },
        { token_uri: 'http://internal-host:8080/probe' },
        { token_uri: 'https://oauth2.google.com/token' },
        { token_uri: 'https://accounts.google.com/o/oauth2/token' },
    ])('rejects invalid account fields %o', fields => expectInvalid(validJson(fields)))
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
