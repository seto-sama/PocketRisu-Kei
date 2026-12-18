import { describe, expect, it } from 'vitest'
import { normalizePresetTagFields } from './tags'

describe('preset tags', () => {
  it('normalizes legacy scalar folder membership into canonical tags', () => {
    const value = normalizePresetTagFields({ folderId: 'legacy' })
    expect(value).toEqual({ tagIds: ['legacy'] })
  })
})
