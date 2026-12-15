import type { Change } from 'diff'
import type { PromptItem } from '../process/prompt'
import { loadDiffModule } from './textDiff'

export type DiffStyle = 'line' | 'intraline'
const SIM_THRESHOLD = 0.35
const DEFAULT_BAND_MIN = 15
const DEFAULT_BAND_RATIO = 0.15
const FULL_DP_LIMIT = 100
const BANDED_DP_LIMIT = 1000

export type DiffCounts = { modifiedCount: number; addedCount: number; removedCount: number }
export type SimpleDiff = 'same' | 'add' | 'remove'

export type PromptCard = {
    type: PromptItem['type']
    header: string
    name: string
    body: string | null
}

type LineRole = 'name' | 'header' | 'body'
export type ModifiedLine = { k: 'modify'; role: LineRole; left: string; right: string; tokens?: Change[] }
export type DiffPart = ModifiedLine | { k: SimpleDiff; role: LineRole; text: string }
export type CardDiff = { k: DiffPart['k']; parts: DiffPart[]; counts: DiffCounts }
export type CardDiffResult = { parts: CardDiff[]; counts: DiffCounts; cardCounts: DiffCounts }

function emptyCounts(): DiffCounts {
    return { modifiedCount: 0, addedCount: 0, removedCount: 0 }
}

export async function comparePromptCards(
    prompt1: PromptCard[],
    prompt2: PromptCard[],
    style: DiffStyle,
    signal: AbortSignal,
): Promise<CardDiffResult | null> {
    const diff = await loadDiffModule()
    if (signal.aborted) return null
    const changes = diff.diffArrays(prompt1, prompt2, {
        comparator: (x, y) => x.type === y.type && x.name === y.name && x.header === y.header && x.body === y.body,
    })
    const result: CardDiffResult = { parts: [], counts: emptyCounts(), cardCounts: emptyCounts() }

    function append(k: CardDiff['k'], card: PromptCard, replacement?: PromptCard) {
        const parts: DiffPart[] = []
        const counts = emptyCounts()
        function simple(kind: SimpleDiff, role: LineRole, text: string) {
            parts.push({ k: kind, role, text })
            if (kind === 'add') counts.addedCount++
            if (kind === 'remove') counts.removedCount++
        }
        function modify(role: LineRole, left: string, right: string) {
            if (style === 'intraline') {
                parts.push({ k: 'modify', role, left, right, tokens: diff.diffWordsWithSpace(left, right) })
                counts.modifiedCount++
            } else {
                parts.push({ k: 'modify', role, left, right })
                counts.removedCount++
                counts.addedCount++
            }
        }

        // Metadata always occupies the first two rows. Only body lines can shift.
        for (const role of ['name', 'header'] as const) {
            if (replacement && card[role] !== replacement[role]) modify(role, card[role], replacement[role])
            else simple(k === 'modify' ? 'same' : k, role, card[role])
        }
        const body = card.body?.split('\n') ?? []
        if (k !== 'modify') {
            if (k === 'add') result.cardCounts.addedCount++
            if (k === 'remove') result.cardCounts.removedCount++
            for (const text of body) simple(k, 'body', text)
        } else {
            result.cardCounts.modifiedCount++
            const lines = diff.diffArrays(body, replacement?.body?.split('\n') ?? [])
            for (let i = 0; i < lines.length; i++) {
                const change = lines[i]
                if (change.removed && lines[i + 1]?.added) {
                    for (const { left, right } of alignLines(change.value, lines[++i].value)) {
                        if (left !== undefined && right !== undefined) modify('body', left, right)
                        else if (left !== undefined) simple('remove', 'body', left)
                        else if (right !== undefined) simple('add', 'body', right)
                    }
                } else {
                    const kind = change.added ? 'add' : change.removed ? 'remove' : 'same'
                    for (const text of change.value) simple(kind, 'body', text)
                }
            }
        }
        result.parts.push({ k, parts, counts })
        result.counts.modifiedCount += counts.modifiedCount
        result.counts.addedCount += counts.addedCount
        result.counts.removedCount += counts.removedCount
    }

    for (let i = 0; i < changes.length; i++) {
        const change = changes[i]
        if (!change.removed || !changes[i + 1]?.added) {
            const kind = change.added ? 'add' : change.removed ? 'remove' : 'same'
            for (const card of change.value) append(kind, card)
            continue
        }
        const removed = change.value
        const added = changes[++i].value
        for (let j = 0; j < Math.max(removed.length, added.length); j++) {
            const left = removed[j]
            const right = added[j]
            if (left && right && left.type === right.type) {
                append('modify', left, right)
            } else {
                if (left) append('remove', left)
                if (right) append('add', right)
            }
        }
    }
    return result
}

type Pair = {
    leftIndex: number
    rightIndex: number
}

type BigramProfile = {
    counts: Map<number, number>
    total: number
}

type PreparedLine = {
    raw: string
    norm: string
    trimmedLen: number
    profile: BigramProfile
}

function normalizeText(s: string): string {
    return s
        .replace(/^[\s>*\-•]+/, '')
        .replace(/\s+/g, ' ')
        .replace(/[!?.,]+$/, '')
        .toLowerCase()
}

function buildBigramProfile(s: string): BigramProfile {
    const len = s.length
    const counts = new Map<number, number>()

    for (let i = 0; i < len - 1; i++) {
        const k = (s.charCodeAt(i) << 16) | s.charCodeAt(i + 1)
        counts.set(k, (counts.get(k) ?? 0) + 1)
    }

    return { counts, total: Math.max(0, len - 1) }
}

function prepareLines(lines: string[]): PreparedLine[] {
    return lines.map(raw => {
        const trimmed = raw.trim()
        const norm = normalizeText(trimmed)
        return { raw, norm, trimmedLen: trimmed.length, profile: buildBigramProfile(norm) }
    })
}

function diceFromProfiles(a: BigramProfile, b: BigramProfile): number {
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

function prefixSuffixScore(a: string, b: string): number {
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

function mixScore(ps: number, dice: number): number {
    return PS_WEIGHT * ps + DICE_WEIGHT * dice
}

function lineSimilarity(a: PreparedLine, b: PreparedLine, threshold: number): number {
    if (a.trimmedLen === 0 || b.trimmedLen === 0) return 0
    if (a.raw === b.raw) return 1
    if (a.norm.length === 0 || b.norm.length === 0) return 0

    const minRaw = Math.min(a.raw.length, b.raw.length)
    const maxRaw = Math.max(a.raw.length, b.raw.length)
    const r = minRaw / maxRaw
    const psUpperBound = 2 * r - r * r

    const na = a.profile.total
    const nb = b.profile.total
    const hasBigrams = na > 0 && nb > 0
    const diceUpperBound = hasBigrams ? (2 * Math.min(na, nb)) / (na + nb) : 0

    if (mixScore(psUpperBound, diceUpperBound) < threshold) return 0

    const ps = prefixSuffixScore(a.raw, b.raw)

    if (a.norm === b.norm) {
        const sim = mixScore(ps, 1)
        return sim >= threshold ? sim : 0
    }

    const maxSim = mixScore(ps, diceUpperBound)
    if (maxSim < threshold) return 0
    const dice = hasBigrams ? diceFromProfiles(a.profile, b.profile) : 0

    return mixScore(ps, dice)
}

const DIR_UP = 1
const DIR_LEFT = 2
const DIR_DIAG = 3

function alignByDP(leftOrig: string[], rightOrig: string[]): Pair[] {
    const maxLen = Math.max(leftOrig.length, rightOrig.length)
    // Single replacements and very large blocks pair by position.
    if (maxLen === 1 || maxLen > BANDED_DP_LIMIT) return []
    const bandWidth =
        maxLen <= FULL_DP_LIMIT ? maxLen : Math.max(DEFAULT_BAND_MIN, Math.floor(maxLen * DEFAULT_BAND_RATIO))
    const left = prepareLines(leftOrig)
    const right = prepareLines(rightOrig)

    const n = left.length
    const m = right.length
    const stride = Math.min(m + 1, 2 * bandWidth + 1)
    const dirs = new Uint8Array(n * stride)
    let previousScores = new Float32Array(m + 1)
    let currentScores = new Float32Array(m + 1)

    const slope = m / n
    const rowStart = (i: number) => Math.max(1, Math.round(i * slope) - bandWidth)
    const rowOffset = (i: number) => (i - 1) * stride - rowStart(i)

    for (let i = 1; i <= n; i++) {
        const jStart = rowStart(i)
        const jEnd = Math.min(m, Math.round(i * slope) + bandWidth)
        const offset = rowOffset(i)
        currentScores.fill(0)

        for (let j = jStart; j <= jEnd; j++) {
            let best = previousScores[j]
            let from = DIR_UP

            if (currentScores[j - 1] > best) {
                best = currentScores[j - 1]
                from = DIR_LEFT
            }

            const aLine = left[i - 1]
            const bLine = right[j - 1]

            const sim = lineSimilarity(aLine, bLine, SIM_THRESHOLD)
            if (sim >= SIM_THRESHOLD) {
                const cand = previousScores[j - 1] + sim
                if (cand > best) {
                    best = cand
                    from = DIR_DIAG
                }
            }

            currentScores[j] = best
            dirs[offset + j] = from
        }

        const completedScores = previousScores
        previousScores = currentScores
        currentScores = completedScores
    }

    const pairs: Pair[] = []
    let i = n
    let j = m

    outer: while (i > 0 && j > 0) {
        if (j < rowStart(i) || j > Math.round(i * slope) + bandWidth) break
        const d = dirs[rowOffset(i) + j]
        switch (d) {
            case DIR_DIAG:
                pairs.push({ leftIndex: i - 1, rightIndex: j - 1 })
                i--
                j--
                break
            case DIR_UP:
                i--
                break
            case DIR_LEFT:
                j--
                break
            default:
                break outer
        }
    }

    return pairs.reverse()
}

function* alignLines(left: string[], right: string[]) {
    const pairs = alignByDP(left, right)
    let i = 0
    let j = 0
    for (let k = 0; k <= pairs.length; k++) {
        const anchor = pairs[k]
        const endLeft = anchor?.leftIndex ?? left.length
        const endRight = anchor?.rightIndex ?? right.length
        while (i < endLeft || j < endRight) {
            yield {
                left: i < endLeft ? left[i++] : undefined,
                right: j < endRight ? right[j++] : undefined,
            }
        }
        if (anchor) {
            yield { left: left[i++], right: right[j++] }
        }
    }
}
