import { describe, expect, it } from 'vitest'
import { isTrashExpired } from '../trashRetention'

const deletedAt = Date.UTC(2026, 8, 1)
const day = 24 * 60 * 60 * 1000

describe('trash retention', () => {
  it('never expires trash when automatic deletion is disabled', () => {
    expect(isTrashExpired(deletedAt, 0, deletedAt + 3650 * day)).toBe(false)
  })

  it('uses the deletion timestamp and chosen retention, not the settings change time', () => {
    const now = deletedAt + 4 * day
    expect(isTrashExpired(deletedAt, 7, now)).toBe(false)
    expect(isTrashExpired(deletedAt, 2, now)).toBe(true)
  })

  it.each([undefined, null, 0, NaN, Infinity, -1])('never deletes an untrashed or invalid entry (%s)', timestamp => {
    expect(isTrashExpired(timestamp, 3, deletedAt + 4 * day)).toBe(false)
  })
})
