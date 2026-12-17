import { beforeEach, describe, expect, it, vi } from 'vitest'
import { publicStats, syncPublicStatsVisibility } from './publicStats.svelte'

describe('public statistics visibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    publicStats.current = null
  })

  it('loads statistics when they are visible', async () => {
    const stats = { dau: 10, yesterdayDau: 9, visits: 15, timezone: 'UTC' }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(stats), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await syncPublicStatsVisibility(false)
    expect(fetchMock).toHaveBeenCalledWith('/api/system/public-stats')
    expect(publicStats.current).toEqual(stats)
  })
})
