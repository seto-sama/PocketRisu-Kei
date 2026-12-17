import { describe, expect, it } from 'vitest'
import { applyGenerationInputMetadata } from './generationInputMetadata.js'

describe('generation input metadata', () => {
  it('updates durable activity metadata and drops legacy device state', () => {
    const database = {
      statics: { messages: 4, imports: 2 },
      characters: [{ chaId: 'character', chatPage: 2, lastInteraction: 1 }],
    }
    expect(applyGenerationInputMetadata(database, 'character', 1234)).toEqual({
      messages: 5,
      lastInteraction: 1234,
    })
    expect(database).toEqual({
      statics: { messages: 5, imports: 2 },
      characters: [{ chaId: 'character', lastInteraction: 1234 }],
    })
  })
})
