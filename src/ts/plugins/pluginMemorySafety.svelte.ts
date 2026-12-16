import type { PluginStorageExclusion, PluginStorageStartupStats } from '../storage/nodeStorage'

const MEGABYTE = 1024 * 1024
const WARNING_THRESHOLD_KEY = 'pluginStorageWarningMB'
export const DEFAULT_PLUGIN_STORAGE_WARNING_MB = 256
// Shared disableable number settings use -1000 for an empty input.
const DISABLED_THRESHOLD = -1000

export function getPluginStorageWarningMB(): number {
    const stored = localStorage.getItem(WARNING_THRESHOLD_KEY)
    const value = stored === null ? NaN : Number(stored)
    return Number.isFinite(value) && (value >= 0 || value === DISABLED_THRESHOLD)
        ? value
        : DEFAULT_PLUGIN_STORAGE_WARNING_MB
}

export function setPluginStorageWarningMB(value: number): void {
    if (!Number.isFinite(value) || (value < 0 && value !== DISABLED_THRESHOLD)) return
    localStorage.setItem(WARNING_THRESHOLD_KEY, String(value))
}

export function getPluginStorageWarningBytes(): number | null {
    const value = getPluginStorageWarningMB()
    return value === DISABLED_THRESHOLD ? null : value * MEGABYTE
}

export interface PluginMemoryDecision {
    excludedPluginNames: string[]
    excludeUnclassified: boolean
    excludeAll: boolean
}

export interface PluginMemoryPromptData {
    stats: PluginStorageStartupStats
    thresholdBytes: number
    resolve: (decision: PluginMemoryDecision) => void
}

interface PluginMemorySessionState {
    disableAll: boolean
    disabledPluginNames: string[]
}

let prompt = $state<PluginMemoryPromptData | null>(null)
let session = $state<PluginMemorySessionState>({ disableAll: false, disabledPluginNames: [] })

export const pluginMemoryState = {
    get prompt() {
        return prompt
    },
}

export function requestPluginMemoryDecision(
    stats: PluginStorageStartupStats,
    thresholdBytes: number,
): Promise<PluginMemoryDecision> {
    return new Promise(resolve => {
        prompt = { stats, thresholdBytes, resolve }
    })
}

export function settlePluginMemoryPrompt(decision: PluginMemoryDecision): void {
    const current = prompt
    prompt = null
    current?.resolve(decision)
}

export function selectedPluginStorageBytes(
    stats: PluginStorageStartupStats,
    enabledPluginNames: readonly string[],
    unclassifiedEnabled: boolean,
): number {
    const enabled = new Set(enabledPluginNames)
    return stats.plugins.reduce(
        (sum, plugin) => sum + (enabled.has(plugin.name) ? plugin.bytes : 0),
        unclassifiedEnabled ? stats.unclassifiedBytes : 0,
    )
}

export function buildPluginMemoryDecision(
    stats: PluginStorageStartupStats,
    enabledPluginNames: readonly string[],
    unclassifiedEnabled: boolean,
): PluginMemoryDecision {
    const enabled = new Set(enabledPluginNames)
    const excludedPluginNames = stats.plugins.map(plugin => plugin.name).filter(name => !enabled.has(name))
    return {
        excludedPluginNames,
        excludeUnclassified: !unclassifiedEnabled,
        excludeAll: excludedPluginNames.length === stats.plugins.length && !unclassifiedEnabled,
    }
}

export function applyPluginMemoryDecision(decision: PluginMemoryDecision): PluginStorageExclusion | null {
    session = {
        disableAll: decision.excludeAll,
        disabledPluginNames: decision.excludedPluginNames,
    }
    if (decision.excludeAll) return { all: true }
    if (decision.excludedPluginNames.length === 0 && !decision.excludeUnclassified) return null
    return {
        pluginNames: decision.excludedPluginNames,
        unclassified: decision.excludeUnclassified,
    }
}

export function pluginDisabledForMemorySession(plugin: { name?: string }): boolean {
    if (session.disableAll) return true
    if (plugin.name && session.disabledPluginNames.includes(plugin.name)) return true
    return false
}
