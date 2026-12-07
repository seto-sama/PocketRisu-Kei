import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    publicStats,
    syncPublicStatsVisibility,
} from './publicStats.svelte'

describe('public statistics visibility', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        publicStats.current = null
    })

    it('clears existing statistics without making a request when hidden', async () => {
        publicStats.current = { dau: 10, yesterdayDau: 9, visits: 15, timezone: 'UTC' }
        const fetchMock = vi.spyOn(globalThis, 'fetch')

        await syncPublicStatsVisibility(true)

        expect(fetchMock).not.toHaveBeenCalled()
        expect(publicStats.current).toBeNull()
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

        expect(fetchMock).toHaveBeenCalledOnce()
        expect(fetchMock).toHaveBeenCalledWith('/api/system/public-stats')
        expect(publicStats.current).toEqual(stats)
    })

    it('ignores a response that finishes after statistics are hidden', async () => {
        let resolveResponse!: (response: Response) => void
        vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(resolve => {
            resolveResponse = resolve
        }))

        const loading = syncPublicStatsVisibility(false)
        await syncPublicStatsVisibility(true)
        resolveResponse(new Response(JSON.stringify({ dau: 10, yesterdayDau: 9, visits: 15, timezone: 'UTC' })))
        await loading

        expect(publicStats.current).toBeNull()
    })
})
