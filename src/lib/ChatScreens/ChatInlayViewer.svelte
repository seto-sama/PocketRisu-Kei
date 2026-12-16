<script lang="ts">
    import { onMount, untrack } from 'svelte'
    import { deleteMessages, deleteSwipeWithUndo, editMessageWithUndo } from 'src/ts/chatUndo'
    import { getInlayAssetUrl, getInlayExplorerItemsBatch, type InlayExplorerItem } from 'src/ts/process/files/inlays'
    import type { character, Chat } from 'src/ts/storage/database.svelte'
    import { invalidateChatMessageRender } from 'src/ts/stores.svelte'
    import AssetViewerActions from '../UI/components/AssetViewerActions.svelte'
    import FullscreenImageViewer from '../UI/components/FullscreenImageViewer.svelte'
    import InlayViewerMetadata from '../UI/components/InlayViewerMetadata.svelte'
    import { copyInlayReference, downloadInlayAsset } from '../UI/inlayViewerActions'
    import {
        collectChatInlayViewerEntries,
        removeChatInlayOccurrence,
        type ChatInlayViewerEntry,
    } from './chatInlayViewer'

    let {
        target,
        firstMessage,
        owner,
        chat,
        onClose,
    }: {
        target: ChatInlayViewerEntry
        firstMessage: string
        owner: character
        chat: Chat
        onClose: () => void
    } = $props()

    let entries = $state.raw([untrack(() => target)])
    let items = $state.raw<Record<string, InlayExplorerItem>>({})
    let index = $state(0)
    let request = 0
    let deleting = false
    const entry = $derived(entries[index])
    const item = $derived(items[entry.id])
    const onDelete = $derived(entry.messageIndex >= 0 ? deleteReference : undefined)

    onMount(() => {
        void loadImages(collectChatInlayViewerEntries(firstMessage, chat.message))
        return () => {
            request++
        }
    })

    async function loadImages(room: ChatInlayViewerEntry[]) {
        const run = ++request
        const ids = new Set([entry.id])
        for (const e of room) ids.add(e.id)
        let images = room
        try {
            const resolved = await getInlayExplorerItemsBatch([...ids])
            if (run !== request) return
            items = resolved
            images = room.filter(e => items[e.id]?.type === 'image')
        } catch (error) {
            if (run !== request) return
            console.warn('[InlayViewer] Failed to resolve room assets', error)
        }
        const selected = images.findIndex(
            e => e.id === entry.id && e.messageIndex === entry.messageIndex && e.occurrence === entry.occurrence,
        )
        // Keep a stale image open alone rather than jumping to another message.
        if (selected < 0) return
        entries = images
        index = selected
    }

    function download() {
        if (item) return downloadInlayAsset(item.id)
    }

    async function deleteReference() {
        const { messageIndex } = entry
        const message = chat.message[messageIndex]
        if (!message || deleting) return
        const next = removeChatInlayOccurrence(message.data, entry)
        if (next === message.data) return
        deleting = true
        try {
            if (next.trim()) {
                editMessageWithUndo(owner, chat, message, next)
                invalidateChatMessageRender(messageIndex)
            } else if (deleteSwipeWithUndo(owner, chat, message)) {
                invalidateChatMessageRender(messageIndex)
            } else {
                deleteMessages(owner, chat, messageIndex)
            }
            const room = collectChatInlayViewerEntries(firstMessage, chat.message)
            const remaining = room.filter(e => !items[e.id] || items[e.id].type === 'image')
            if (!remaining.length) return onClose()
            entries = remaining
            index = Math.min(index, remaining.length - 1)
            await loadImages(room)
        } finally {
            deleting = false
        }
    }
</script>

<FullscreenImageViewer
    open
    src={getInlayAssetUrl(entry.id)}
    alt={entry.id}
    title={item?.name ?? entry.id}
    subtitle={entry.id}
    position={index}
    total={entries.length}
    canGoPrev={index > 0}
    canGoNext={index < entries.length - 1}
    onOpenChange={open => {
        if (!open) onClose()
    }}
    onPrev={() => {
        if (index > 0) index--
    }}
    onNext={() => {
        if (index < entries.length - 1) index++
    }}
    {onDelete}
    onDownload={download}
>
    {#snippet actions()}
        {#if item}
            <AssetViewerActions onCopy={() => copyInlayReference(entry.id)} onDownload={download} {onDelete} />
        {/if}
    {/snippet}
    {#snippet metadataOverlay()}
        {#if item}
            <InlayViewerMetadata {item} characterName={owner.name} chatName={chat.name} />
        {/if}
    {/snippet}
</FullscreenImageViewer>
