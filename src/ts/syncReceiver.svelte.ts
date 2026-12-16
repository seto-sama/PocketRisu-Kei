import { chatKey } from '../../shared/chatShape.mjs'
import { entityKey } from '../../shared/entities.mjs'
import type { EntityTarget } from './storage/nodeStorage'
import { awaitChatGenerationCanonical } from './storage/chatWorkingCopy'
import { forageStorage } from './storage/autoStorage'
import { getSyncClientId } from './storage/nodeStorage'
import { finishRevenantWorkflowRequestStatuses } from './process/revenant/jobStatus'
import { emitRevenantWorkflowSyncReady, emitRevenantWorkflowUpdate } from './process/revenant/workflow'
import { reconcileServerDatabase, type SyncChatTarget } from './sync/databaseSync'
import { refreshBookmarkCatalog } from './bookmarks/bookmarkService.svelte'
import { refreshKeiClipboard } from './clipboard/keiClipboard.svelte'
import {
    refreshInlayCompressionStatus,
    updateInlayCompressionFromSync,
    type InlayCompressionStatus,
} from './media/inlayCompression.svelte'

type SyncMessage = {
    type: string
    etag?: string
    revision?: number
    entities?: EntityTarget[]
    chatEtag?: string
    chats?: SyncChatTarget[]
    allChats?: boolean
    workflowId?: string
    characterId?: string
    roomId?: string
    status?: string
    reason?: string
}

function startSyncTransport(onMessage: (message: SyncMessage) => void) {
    let socket: WebSocket | null = null
    let stopped = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null

    async function connect() {
        if (stopped) return
        try {
            const auth = await forageStorage.createAuth()
            const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
            const url = `${protocol}//${location.host}/sync?client-id=${encodeURIComponent(getSyncClientId())}&risu-auth=${encodeURIComponent(auth)}`
            socket = new WebSocket(url)
            socket.onmessage = event => {
                try {
                    onMessage(JSON.parse(String(event.data)) as SyncMessage)
                } catch {}
            }
            socket.onclose = () => {
                socket = null
                if (!stopped) reconnectTimer = setTimeout(() => void connect(), 2_000)
            }
            socket.onerror = () => socket?.close()
        } catch {
            if (!stopped) reconnectTimer = setTimeout(() => void connect(), 2_000)
        }
    }

    void connect()
    return () => {
        stopped = true
        if (reconnectTimer) clearTimeout(reconnectTimer)
        socket?.close()
        socket = null
    }
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null
let refreshInFlight: Promise<void> | null = null
const pendingChats = new Set<string>()
const pendingTerminalCanonicalChats = new Set<string>()
let pendingAllChats = false
let pendingAllEntities = false
let pendingReconnect = false
const pendingEntities = new Map<string, EntityTarget>()

function isTerminalCanonicalReason(reason?: string) {
    return reason === 'generation-result' || reason === 'generation-cancelled' || reason === 'canonical-handoff'
}

async function refreshFromServer() {
    if (refreshInFlight) return refreshInFlight
    const changedChats = new Set(pendingChats)
    const terminalCanonicalChats = new Set(pendingTerminalCanonicalChats)
    const refreshAllChats = pendingAllChats
    const entities = pendingAllEntities ? undefined : [...pendingEntities.values()]
    const reconnect = pendingReconnect
    pendingEntities.clear()
    pendingAllEntities = false
    pendingReconnect = false
    pendingChats.clear()
    pendingTerminalCanonicalChats.clear()
    pendingAllChats = false

    refreshInFlight = reconcileServerDatabase(changedChats, refreshAllChats, terminalCanonicalChats, {
        entities,
        reconnect,
    }).finally(() => {
        refreshInFlight = null
        if (
            pendingChats.size > 0 ||
            pendingAllChats ||
            pendingAllEntities ||
            pendingEntities.size > 0 ||
            pendingReconnect
        )
            scheduleRefresh()
    })
    return refreshInFlight
}

function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
        refreshTimer = null
        void refreshFromServer().catch(error => {
            console.error('[Sync] Failed to apply server update:', error)
        })
    }, 80)
}

function handleWorkflowUpdate(message: SyncMessage) {
    if (
        !message.workflowId ||
        !message.characterId ||
        !message.roomId ||
        !['active', 'completed', 'cancelled', 'failed'].includes(message.status ?? '')
    )
        return

    if (message.status !== 'active') {
        // The matching targeted invalidation is sent only after canonical
        // materialization; this merely arms the ownership handoff.
        awaitChatGenerationCanonical(message.characterId, message.roomId)
        finishRevenantWorkflowRequestStatuses({
            workflowId: message.workflowId,
            roomId: message.roomId,
            outcome: message.status === 'completed' ? 'done' : message.status === 'cancelled' ? 'aborted' : 'failed',
        })
    }
    emitRevenantWorkflowUpdate({
        workflowId: message.workflowId,
        characterId: message.characterId,
        roomId: message.roomId,
        status: message.status as 'active' | 'completed' | 'cancelled' | 'failed',
    })
}

function handleSyncMessage(message: SyncMessage) {
    if (message.type === 'sync-ready') {
        if (!Number.isSafeInteger(message.revision) || message.revision !== forageStorage.getBootstrapRevision()) {
            pendingAllEntities = true
            pendingReconnect = true
            scheduleRefresh()
        }
        emitRevenantWorkflowSyncReady()
        void refreshInlayCompressionStatus().catch(error => {
            console.error('[Sync] Failed to refresh inlay compression status:', error)
        })
        // Copies made on other devices while this socket was down sent no invalidation.
        void refreshKeiClipboard().catch(error => {
            console.error('[Sync] Failed to refresh the Kei clipboard:', error)
        })
        return
    }
    if (message.type === 'generation-workflow-updated') {
        handleWorkflowUpdate(message)
        return
    }
    if (message.type === 'privacy-guard-changed') {
        // The visible entities differ per guard state, so reload with the new visibility.
        location.reload()
        return
    }
    if (message.type === 'bookmarks-invalidated') {
        void refreshBookmarkCatalog({ queueIfBusy: true }).catch(error => {
            console.error('[Sync] Failed to refresh bookmarks:', error)
        })
        return
    }
    if (message.type === 'clipboard-invalidated') {
        void refreshKeiClipboard().catch(error => {
            console.error('[Sync] Failed to refresh the Kei clipboard:', error)
        })
        return
    }
    if (message.type === 'inlay-compression-updated') {
        updateInlayCompressionFromSync(message as unknown as InlayCompressionStatus)
        return
    }
    if (message.type !== 'database-invalidated') return

    if (Array.isArray(message.entities)) {
        for (const target of message.entities) pendingEntities.set(entityKey(target), target)
    } else if (!message.chats?.length) pendingAllEntities = true
    if (message.allChats === true) {
        pendingAllChats = true
        pendingAllEntities = true
    }
    for (const chat of message.chats ?? []) {
        if (chat.characterId && chat.chatId) {
            const key = chatKey(chat.characterId, chat.chatId)
            pendingChats.add(key)
            if (isTerminalCanonicalReason(message.reason)) {
                pendingTerminalCanonicalChats.add(key)
                // Sent only after the canonical body is durable, so it can arm handoff without the workflow-status frame.
                awaitChatGenerationCanonical(chat.characterId, chat.chatId)
            }
        }
    }
    scheduleRefresh()
}

export function startSyncReceiver() {
    const stopTransport = startSyncTransport(handleSyncMessage)
    const refreshRequested = (event: Event) => {
        const target = (event as CustomEvent).detail
        if (target?.allChats) {
            pendingAllChats = true
            pendingAllEntities = true
        }
        if (!target?.characterId) pendingAllEntities = true
        if (target?.characterId && target?.chatId) {
            const key = chatKey(target.characterId, target.chatId)
            pendingChats.add(key)
            if (target.terminalCanonical === true) pendingTerminalCanonicalChats.add(key)
        }
        scheduleRefresh()
    }
    window.addEventListener('risu-sync-refresh-requested', refreshRequested)
    return () => {
        window.removeEventListener('risu-sync-refresh-requested', refreshRequested)
        if (refreshTimer) clearTimeout(refreshTimer)
        pendingChats.clear()
        pendingTerminalCanonicalChats.clear()
        pendingEntities.clear()
        pendingAllChats = pendingAllEntities = pendingReconnect = false
        stopTransport()
    }
}
