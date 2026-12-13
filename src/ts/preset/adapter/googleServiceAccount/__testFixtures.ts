import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { vi } from 'vitest'
import { createServiceAccountTokenCache, type ServiceAccountTokenCacheOptions } from './cache'
import type { ParsedServiceAccount } from './serviceAccount'

let cached: { pem: string; publicKey: KeyObject } | undefined

export function getTestKeyPair(): { pem: string; publicKey: KeyObject } {
    if (cached) return cached
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    cached = {
        pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        publicKey,
    }
    return cached
}

export function makeServiceAccountJson(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({
        type: 'service_account',
        private_key_id: 'kid-123',
        private_key: '-----BEGIN PRIVATE KEY-----\nMIIBVwIB...\n-----END PRIVATE KEY-----\n',
        client_email: 'svc@demo-project.iam.gserviceaccount.com',
        token_uri: 'https://oauth2.googleapis.com/token',
        ...overrides,
    })
}

export function makeServiceAccountFixture(
    overrides: Partial<ParsedServiceAccount> = {},
): ParsedServiceAccount {
    const { pem } = getTestKeyPair()
    const sa: ParsedServiceAccount = {
        type: 'service_account',
        clientEmail: 'svc@demo.iam.gserviceaccount.com',
        privateKeyId: 'kid-1',
        privateKey: pem,
        tokenUri: 'https://oauth2.googleapis.com/token',
        sourceJson: '',
        ...overrides,
    }
    if (!sa.sourceJson) {
        sa.sourceJson = makeServiceAccountJson({
            client_email: sa.clientEmail,
            private_key: sa.privateKey,
            private_key_id: sa.privateKeyId,
            token_uri: sa.tokenUri,
        })
    }
    return sa
}

export function makeTokenCacheFixture(now = () => 1_000_000) {
    let issued = 0
    const exchange = vi.fn<ServiceAccountTokenCacheOptions['exchange']>(async () => ({
        accessToken: `token-${++issued}`,
        tokenType: 'Bearer',
        expiresInSeconds: 3600,
        issuedAtMs: now(),
    }))
    return { cache: createServiceAccountTokenCache({ now, exchange }), exchange }
}
