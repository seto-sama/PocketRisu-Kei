// Returns cutoff + 1 when the distance exceeds an integer cutoff.
export function editDistance(a: string, b: string, cutoff = Infinity): number {
    const n = a.length
    const m = b.length
    if (Math.abs(n - m) > cutoff) return cutoff + 1

    if (cutoff < Math.max(n, m)) return boundedDistance(a, b, Math.floor(cutoff))

    const dp = new Array<number>(m + 1)
    for (let j = 0; j <= m; j++) dp[j] = j

    for (let i = 1; i <= n; i++) {
        let prev = dp[0]
        dp[0] = i
        for (let j = 1; j <= m; j++) {
            const tmp = dp[j]
            const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
            dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
            prev = tmp
        }
    }
    return dp[m]
}

// Wavefront Levenshtein
function boundedDistance(a: string, b: string, limit: number): number {
    const offset = limit + 1
    const furthest = new Int32Array(2 * limit + 3)
    furthest.fill(-1)
    const target = a.length - b.length

    for (let edits = 0; edits <= limit; edits++) {
        const remaining = limit - edits
        const first = Math.max(-edits, target - remaining)
        const last = Math.min(edits, target + remaining)
        let left = furthest[offset + first - 1]
        for (let diagonal = first; diagonal <= last; diagonal++) {
            const k = offset + diagonal
            let i = Math.max(left + 1, furthest[k] + 1, furthest[k + 1])
            left = furthest[k]
            while (i < a.length && a.charCodeAt(i) === b.charCodeAt(i - diagonal)) i++
            if (diagonal === target && i >= a.length) return edits
            furthest[k] = i
        }
    }
    return limit + 1
}
