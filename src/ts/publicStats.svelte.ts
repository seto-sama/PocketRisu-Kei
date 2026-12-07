export interface PublicStats {
    dau: number
    yesterdayDau: number
    visits: number
    timezone: string
}

export const publicStats = $state({ current: null as PublicStats | null })
let visibilityRevision = 0

async function fetchPublicStats(revision: number): Promise<void> {
    try {
        const res = await fetch('/api/system/public-stats')
        if (!res.ok) return
        const data: PublicStats = await res.json()
        if (revision === visibilityRevision) publicStats.current = data
    } catch {
    }
}

export async function syncPublicStatsVisibility(hidden: boolean): Promise<void> {
    const revision = ++visibilityRevision
    if (hidden) {
        publicStats.current = null
        return
    }
    await fetchPublicStats(revision)
}
