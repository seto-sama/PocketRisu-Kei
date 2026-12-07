import { writable, get } from "svelte/store"
import { clearRequestStatusAction, setRequestStatusAction } from "./requestStatusActions"

// Memory-only status store: request producers publish, a renderer subscribes; never persisted.

export type RequestPhase =
    | 'connecting'
    | 'thinking'
    | 'responding'
    | 'retrying'
    | 'stalled'
    | 'done' | 'failed' | 'aborted'

export type RequestKind = 'main' | 'translate' | 'memory' | 'sub' | 'image'

export function isTerminalPhase(phase: RequestPhase): boolean {
    return phase === 'done' || phase === 'failed' || phase === 'aborted'
}

export interface StatusBadge {
    key: string
    text: string
    tone?: 'info' | 'success' | 'warn'
}

export interface RequestStatusEntry {
    id: string
    chatId?: string
    characterId?: string
    kind: RequestKind
    label: string
    phase: RequestPhase
    thinkingTokens: number
    responseTokens: number
    tokPerSec: number
    startedAt: number
    lastChunkAt: number
    endedAt?: number
    retryAttempt?: number
    badges: StatusBadge[]
    error?: string
    progress?: { value: number, max: number, node?: string }
    // Tokenized once per tick rather than per chunk, which would be O(n²) over a stream.
    thinkingText: string
    responseText: string
    textDirty: boolean
    tokenSamples: { at: number, tokens: number }[]
}

export const requestStatuses = writable<Map<string, RequestStatusEntry>>(new Map())

export function hasRequestStatus(id: string): boolean {
    return get(requestStatuses).has(id)
}

export function requestStatusIdForJob(job: { jobId: string, chatId?: string }): string {
    return job.chatId || job.jobId
}

// Injected so this store stays free of the tokenizer's WASM import graph.
let tokenCounter: ((text: string) => Promise<number>) | null = null
const pendingTokenWork = new Set<Promise<void>>()

function trackTokenWork(work: Promise<void>): void {
    pendingTokenWork.add(work)
    void work.finally(() => pendingTokenWork.delete(work))
}

export async function settleRequestStatusTokenization(): Promise<void> {
    while (pendingTokenWork.size > 0) {
        await Promise.all([...pendingTokenWork])
    }
}
export function setStatusTokenCounter(fn: ((text: string) => Promise<number>) | null): void {
    tokenCounter = fn
}
function estimateTokenCount(text: string): number {
    if (!text) return 0
    return Math.max(1, Math.round(text.length / 4))
}

export const STALL_THRESHOLD_MS = 3000
export const TOK_PER_SEC_WINDOW_MS = 3000
export const STATUS_TICK_MS = 400
// Keep this above the transport's 600s fetch timeout.
export const STATUS_ABANDON_MS = 20 * 60 * 1000

export function computeTokPerSec(
    samples: { at: number, tokens: number }[],
    now: number,
    windowMs: number = TOK_PER_SEC_WINDOW_MS,
): number {
    const cutoff = now - windowMs
    const inWindow = samples.filter((s) => s.at >= cutoff)
    if (inWindow.length < 2) return 0
    const first = inWindow[0]
    const last = inWindow[inWindow.length - 1]
    const elapsedSec = (last.at - first.at) / 1000
    if (elapsedSec <= 0) return 0
    const delta = last.tokens - first.tokens
    if (delta <= 0) return 0
    return delta / elapsedSec
}

// Always keeps the latest sample so a quiet stream still has a reference point.
export function trimSamples(
    samples: { at: number, tokens: number }[],
    now: number,
    windowMs: number = TOK_PER_SEC_WINDOW_MS,
): { at: number, tokens: number }[] {
    const cutoff = now - windowMs
    const trimmed = samples.filter((s) => s.at >= cutoff)
    if (trimmed.length === 0 && samples.length > 0) {
        return [samples[samples.length - 1]]
    }
    return trimmed
}

export function recomputeEntry(entry: RequestStatusEntry, now: number): RequestStatusEntry {
    if (isTerminalPhase(entry.phase)) return entry

    const tokenSamples = trimSamples(entry.tokenSamples, now)
    const tokPerSec = computeTokPerSec(tokenSamples, now)

    let phase = entry.phase
    const quietFor = now - entry.lastChunkAt
    if (quietFor > STALL_THRESHOLD_MS) {
        if (phase === 'thinking' || phase === 'responding') {
            phase = 'stalled'
        }
    }
    return { ...entry, tokenSamples, tokPerSec, phase }
}

function update(id: string, fn: (e: RequestStatusEntry) => RequestStatusEntry): void {
    requestStatuses.update((m) => {
        const cur = m.get(id)
        if (!cur) return m
        const entry = fn(cur)
        if (entry === cur) return m
        const next = new Map(m)
        next.set(id, entry)
        return next
    })
}

export interface StartStatusInit {
    kind: RequestKind
    label: string
    chatId?: string
    characterId?: string
    phase?: RequestPhase
    now: number
    abortSignal?: AbortSignal
    onActivate?: () => void
}

const abortBindings = new Map<string, () => void>()

function clearAbortBinding(id: string): void {
    abortBindings.get(id)?.()
    abortBindings.delete(id)
}

function bindAbortSignal(id: string, signal?: AbortSignal): void {
    clearAbortBinding(id)
    if (!signal) return
    const onAbort = () => endStatus(id, 'aborted', { now: Date.now() })
    if (signal.aborted) {
        onAbort()
    }
    else {
        signal.addEventListener('abort', onAbort, { once: true })
        abortBindings.set(id, () => signal.removeEventListener('abort', onAbort))
    }
}

export function startStatus(id: string, init: StartStatusInit): void {
    setRequestStatusAction(id, init.onActivate)
    requestStatuses.update((m) => {
        const next = new Map(m)
        next.set(id, {
            id,
            chatId: init.chatId,
            characterId: init.characterId,
            kind: init.kind,
            label: init.label,
            phase: init.phase ?? 'connecting',
            thinkingTokens: 0,
            responseTokens: 0,
            tokPerSec: 0,
            startedAt: init.now,
            lastChunkAt: init.now,
            badges: [],
            thinkingText: '',
            responseText: '',
            textDirty: false,
            tokenSamples: [{ at: init.now, tokens: 0 }],
        })
        return next
    })
    bindAbortSignal(id, init.abortSignal)
    startStatusTimer()
}

export function markPhase(id: string, phase: RequestPhase, now: number, abortSignal?: AbortSignal): void {
    update(id, (e) => {
        // Only an explicitly scheduled retry can reopen a failed attempt.
        if (isTerminalPhase(e.phase) && !(e.phase === 'failed' && phase === 'retrying')) return e
        const retryAttempt = phase === 'retrying' ? (e.retryAttempt ?? 0) + 1 : e.retryAttempt
        return {
            ...e, phase, lastChunkAt: now, retryAttempt,
            ...(phase === 'retrying' ? { error: undefined, endedAt: undefined } : {}),
        }
    })
    const entry = get(requestStatuses).get(id)
    if (entry && !isTerminalPhase(entry.phase)) {
        if (abortSignal) bindAbortSignal(id, abortSignal)
        startStatusTimer()
    }
}

export function appendText(
    id: string,
    delta: { thinking?: string, response?: string },
    now: number,
): void {
    update(id, (e) => {
        if (isTerminalPhase(e.phase)) return e
        const thinkingText = e.thinkingText + (delta.thinking ?? '')
        const responseText = e.responseText + (delta.response ?? '')
        const estTotal = estimateTokenCount(thinkingText) + estimateTokenCount(responseText)
        const phase: RequestPhase = delta.response ? 'responding'
            : delta.thinking ? 'thinking'
            : e.phase
        return {
            ...e,
            phase,
            thinkingText,
            responseText,
            textDirty: true,
            lastChunkAt: now,
            tokenSamples: trimSamples([...e.tokenSamples, { at: now, tokens: estTotal }], now),
        }
    })
}

/** Publishes accumulated text from a replayable journal projection. */
export function observeText(
    id: string,
    text: { thinking?: string, response?: string },
    now: number,
): void {
    update(id, (e) => {
        if (isTerminalPhase(e.phase)) return e
        const thinkingText = text.thinking ?? e.thinkingText
        const responseText = text.response ?? e.responseText
        const phase: RequestPhase = responseText ? 'responding'
            : thinkingText ? 'thinking'
            : e.phase
        if (e.thinkingText === thinkingText && e.responseText === responseText) {
            return phase !== e.phase
                ? { ...e, phase, lastChunkAt: now }
                : e
        }
        const estTotal = estimateTokenCount(thinkingText) + estimateTokenCount(responseText)
        return {
            ...e,
            phase,
            thinkingText,
            responseText,
            textDirty: true,
            lastChunkAt: now,
            tokenSamples: trimSamples([...e.tokenSamples, { at: now, tokens: estTotal }], now),
        }
    })
}

export function addBadge(id: string, badge: StatusBadge): void {
    update(id, (e) => {
        const badges = e.badges.filter((b) => b.key !== badge.key).concat(badge)
        return { ...e, badges }
    })
}

export function setStatusProgress(
    id: string,
    progress: { value: number, max: number, node?: string },
    now = Date.now(),
): void {
    if (!Number.isFinite(progress.value) || !Number.isFinite(progress.max) || progress.max <= 0) return
    update(id, (entry) => isTerminalPhase(entry.phase) ? entry : {
        ...entry,
        progress: {
            value: Math.max(0, Math.min(progress.value, progress.max)),
            max: progress.max,
            ...(progress.node ? { node: progress.node } : {}),
        },
        lastChunkAt: now,
    })
}

export interface EndStatusUsage {
    thinkingTokens?: number
    responseTokens?: number
}

async function countStatusTokens(thinkingText: string, responseText: string): Promise<Required<EndStatusUsage>> {
    const counter = tokenCounter
    const count = async (text: string) => !text ? 0
        : counter ? counter(text) : estimateTokenCount(text)
    const [thinkingTokens, responseTokens] = await Promise.all([count(thinkingText), count(responseText)])
    return { thinkingTokens, responseTokens }
}

export function endStatus(
    id: string,
    outcome: 'done' | 'failed' | 'aborted',
    opts: { now: number, usage?: EndStatusUsage, error?: string } = { now: 0 },
): void {
    let recountBase: EndStatusUsage | undefined
    update(id, (e) => {
        // A request can end through several paths; the first terminal write wins.
        if (isTerminalPhase(e.phase)) {
            if (!opts.usage && opts.error === undefined) return e
            return {
                ...e,
                thinkingTokens: opts.usage?.thinkingTokens ?? e.thinkingTokens,
                responseTokens: opts.usage?.responseTokens ?? e.responseTokens,
                error: opts.error ?? e.error,
            }
        }
        // Provider usage is authoritative; without it the last tick may be stale, so recount below.
        if (opts.usage?.responseTokens === undefined && (e.thinkingText || e.responseText)) {
            recountBase = {
                thinkingTokens: e.thinkingTokens,
                responseTokens: e.responseTokens,
            }
        }
        return {
            ...e,
            phase: outcome,
            endedAt: opts.now,
            thinkingTokens: opts.usage?.thinkingTokens ?? e.thinkingTokens,
            responseTokens: opts.usage?.responseTokens ?? e.responseTokens,
            error: opts.error ?? e.error,
            tokPerSec: 0,
        }
    })
    clearAbortBinding(id)
    if (recountBase) trackTokenWork(finalRecount(id, recountBase))
}

async function finalRecount(id: string, recountBase: EndStatusUsage): Promise<void> {
    const e = get(requestStatuses).get(id)
    if (!e) return
    const thinkingText = e.thinkingText
    const responseText = e.responseText
    try {
        const { thinkingTokens, responseTokens } = await countStatusTokens(thinkingText, responseText)
        update(id, (cur) => {
            // Don't clobber a retry that reused the id; write only to the same terminal entry.
            if (!isTerminalPhase(cur.phase)) return cur
            if (cur.thinkingText !== thinkingText || cur.responseText !== responseText) return cur
            if (
                cur.thinkingTokens !== recountBase.thinkingTokens
                || cur.responseTokens !== recountBase.responseTokens
            ) return cur
            return { ...cur, thinkingTokens, responseTokens }
        })
    } catch {
        // keep last counts
    }
}

export function clearStatus(id: string): void {
    clearAbortBinding(id)
    clearRequestStatusAction(id)
    requestStatuses.update((m) => {
        if (!m.has(id)) return m
        const next = new Map(m)
        next.delete(id)
        return next
    })
}

let tickTimer: ReturnType<typeof setInterval> | null = null

function hasLiveEntries(m: Map<string, RequestStatusEntry>): boolean {
    for (const e of m.values()) {
        if (!isTerminalPhase(e.phase)) return true
    }
    return false
}

// Tokenizing can outlast a tick, so skip entries already in flight.
const tokenizing = new Set<string>()

export async function refreshRequestStatusTokenCounts(): Promise<void> {
    const snapshot = get(requestStatuses)
    for (const [id, e] of snapshot) {
        if (!e.textDirty || tokenizing.has(id) || isTerminalPhase(e.phase)) continue
        if (!e.thinkingText && !e.responseText) {
            update(id, (cur) => (cur.textDirty ? { ...cur, textDirty: false } : cur))
            continue
        }
        tokenizing.add(id)
        const thinkingText = e.thinkingText
        const responseText = e.responseText
        try {
            const { thinkingTokens, responseTokens } = await countStatusTokens(thinkingText, responseText)
            update(id, (cur) => {
                // endStatus already wrote the authoritative usage.
                if (isTerminalPhase(cur.phase)) return cur
                // New text during tokenization keeps it dirty for the next tick.
                const stillCurrent = cur.thinkingText === thinkingText && cur.responseText === responseText
                return {
                    ...cur,
                    thinkingTokens,
                    responseTokens,
                    textDirty: stillCurrent ? false : cur.textDirty,
                }
            })
        } catch {
            // keep previous counts; leave textDirty so a later tick retries
        } finally {
            tokenizing.delete(id)
        }
    }
}

function tick(): void {
    const now = Date.now()
    let changed = false
    const abandonedIds: string[] = []
    requestStatuses.update((m) => {
        if (m.size === 0) return m
        const next = new Map<string, RequestStatusEntry>()
        for (const [id, e] of m) {
            if (!isTerminalPhase(e.phase) && now - e.startedAt > STATUS_ABANDON_MS) {
                changed = true
                abandonedIds.push(id)
                continue
            }
            const re = recomputeEntry(e, now)
            if (re !== e) changed = true
            next.set(id, re)
        }
        return changed ? next : m
    })
    for (const id of abandonedIds) {
        clearAbortBinding(id)
        clearRequestStatusAction(id)
    }
    trackTokenWork(refreshRequestStatusTokenCounts())
    if (!hasLiveEntries(get(requestStatuses))) {
        stopStatusTimer()
    }
}

function startStatusTimer(): void {
    if (tickTimer !== null) return
    tickTimer = setInterval(tick, STATUS_TICK_MS)
}

export function stopStatusTimer(): void {
    if (tickTimer !== null) {
        clearInterval(tickTimer)
        tickTimer = null
    }
}
