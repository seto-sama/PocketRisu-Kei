// Past the cutoff, callers only need to know the strings are too far apart.
export function editDistance(a: string, b: string, cutoff = Infinity): number {
    const n = a.length
    const m = b.length
    if (Math.abs(n - m) > cutoff) return cutoff + 1

    const dp = new Array<number>(m + 1)
    for (let j = 0; j <= m; j++) dp[j] = j

    for (let i = 1; i <= n; i++) {
        let prev = dp[0]
        dp[0] = i
        let rowMin = dp[0]
        for (let j = 1; j <= m; j++) {
            const tmp = dp[j]
            const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
            dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
            prev = tmp
            if (dp[j] < rowMin) rowMin = dp[j]
        }
        if (rowMin > cutoff) return cutoff + 1
    }
    return dp[m]
}
