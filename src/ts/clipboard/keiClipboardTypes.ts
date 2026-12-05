import type { Hotkey } from '../defaulthotkeys'

export interface KeiClipboardEntry {
    id: string
    text: string
    createdAt: number
    pinned: boolean
}

export interface KeiClipboardCatalog {
    entries: KeiClipboardEntry[]
}

export interface PluginClipboardState {
    enabled: boolean
    hasText: boolean
    hotkey?: Hotkey
}
