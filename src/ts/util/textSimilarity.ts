export type BigramProfile = { counts: Map<number, number>; total: number }

export function buildBigramProfile(s: string): BigramProfile {
  const len = s.length
  const counts = new Map<number, number>()
  for (let i = 0; i < len - 1; i++) {
    const k = (s.charCodeAt(i) << 16) | s.charCodeAt(i + 1)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return { counts, total: Math.max(0, len - 1) }
}

export function diceFromProfiles(a: BigramProfile, b: BigramProfile): number {
  if (a.total === 0 || b.total === 0) return 0
  let small = a,
    large = b
  if (a.counts.size > b.counts.size) {
    small = b
    large = a
  }
  let inter = 0
  for (const [k, ca] of small.counts) {
    const cb = large.counts.get(k)
    if (cb) inter += Math.min(ca, cb)
  }
  return (2 * inter) / (a.total + b.total)
}

export function prefixSuffixScore(a: string, b: string): number {
  const la = a.length
  const lb = b.length
  const minLen = Math.min(la, lb)
  if (!minLen) return la === lb ? 1 : 0
  let prefix = 0
  while (prefix < minLen && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++
  let suffix = 0
  while (suffix + prefix < minLen && a.charCodeAt(la - 1 - suffix) === b.charCodeAt(lb - 1 - suffix)) {
    suffix++
  }
  const maxLen = Math.max(la, lb)
  const edgeMatchCount = prefix + suffix
  const sMax = edgeMatchCount / maxLen
  const sMin = edgeMatchCount / minLen
  const lengthRatio = minLen / maxLen
  // As lengths diverge, weigh the longer line more heavily.
  return sMax + (sMin - sMax) * lengthRatio
}

const PS_WEIGHT = 0.4
const DICE_WEIGHT = 0.6

export function mixScore(ps: number, dice: number): number {
  return PS_WEIGHT * ps + DICE_WEIGHT * dice
}
