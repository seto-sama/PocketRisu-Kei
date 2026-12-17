import { describe, expect, it } from 'vitest'

import {
  trimJournalReplay,
  encodeGenerationRequest,
  decodeGenerationRequest,
  MAX_GENERATION_BODY_BYTES,
} from './protocol'
import { encodeBinaryMessage } from '../../../network/binaryMessage'

describe('generation binary protocol', () => {
  it('enforces the raw request limit on both sender and receiver', () => {
    const body = new Uint8Array(MAX_GENERATION_BODY_BYTES + 1)
    expect(() => encodeGenerationRequest({ body })).toThrow('Request body too large')
    expect(() => decodeGenerationRequest(encodeBinaryMessage({}, body))).toThrow('Request body too large')
  })
})

describe('trimJournalReplay', () => {
  const bytes = new TextEncoder().encode('abcdefgh')

  it('removes bytes already delivered before a reconnect', () => {
    expect(new TextDecoder().decode(trimJournalReplay(bytes, 4, 7)!)).toBe('defgh')
    expect(trimJournalReplay(bytes, 4, 12)).toBeNull()
  })
})
