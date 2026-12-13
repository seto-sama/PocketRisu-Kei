import { forageStorage } from '../storage/autoStorage'
import { createEntityId } from '../id'
import type { PresetTag } from '../preset/tags'
import type { Chat } from '../storage/database.svelte'
import { DBState } from '../stores.svelte'
import { applyBookmarkCompatibility, stripBookmarkCompatibility } from './bookmarkData'
import type {
    BookmarkCatalog,
    BookmarkTarget,
} from './bookmarkTypes'

const emptyCatalog: BookmarkCatalog = { revision: 0, entries: [] }

let catalog = $state.raw<BookmarkCatalog>(emptyCatalog)
let keys = $state.raw(new Set<string>())
let catalogLoading = $state(false)
let catalogLoaded = false

export const bookmarkState = {
    get catalog() { return catalog },
    get keys() { return keys },
    get loading() { return catalogLoading },
}

let catalogRequest: Promise<BookmarkCatalog> | null = null
let refreshQueued = false

export function bookmarkKey(target: BookmarkTarget): string {
    return `${target.characterId}\u0000${target.chatId}\u0000${target.messageId}`
}

function installCatalog(next: BookmarkCatalog): BookmarkCatalog {
    if (next.revision >= catalog.revision) {
        catalog = next
        keys = new Set(next.entries.map(entry => bookmarkKey(entry)))
    }
    catalogLoaded = true
    return next
}

export async function refreshBookmarkCatalog(
    options?: { queueIfBusy?: boolean },
): Promise<BookmarkCatalog> {
    if (catalogRequest) {
        if (options?.queueIfBusy) refreshQueued = true
        return catalogRequest
    }
    catalogLoading = true
    catalogRequest = forageStorage.realStorage.fetchBookmarkCatalog()
        .then(installCatalog)
        .finally(() => {
            catalogLoading = false
            catalogRequest = null
            if (refreshQueued) {
                refreshQueued = false
                void refreshBookmarkCatalog().catch(error => {
                    console.error('[bookmarks] Queued catalog refresh failed', error)
                })
            }
        })
    return catalogRequest
}

export function ensureBookmarkCatalog(): Promise<BookmarkCatalog> {
    return catalogLoaded
        ? Promise.resolve(catalog)
        : refreshBookmarkCatalog()
}

export async function createBookmark(
    target: BookmarkTarget,
    name: string,
): Promise<void> {
    installCatalog(await forageStorage.realStorage.putBookmark({ ...target, name }))
}

export async function deleteBookmark(target: BookmarkTarget): Promise<void> {
    installCatalog(await forageStorage.realStorage.deleteBookmark(target))
}

export async function renameBookmark(target: BookmarkTarget, name: string): Promise<void> {
    installCatalog(await forageStorage.realStorage.patchBookmark(target, { name }))
}

export async function assignBookmarkTags(
    target: BookmarkTarget,
    tagIds: string[],
): Promise<void> {
    installCatalog(await forageStorage.realStorage.patchBookmark(target, { tagIds }))
}

// Mirror tag deletion until the settings save reaches the server.
export function forgetBookmarkTag(tagId: string): void {
    catalog = {
        ...catalog,
        entries: catalog.entries.map(entry => ({ ...entry, tagIds: entry.tagIds.filter(id => id !== tagId) })),
    }
}

export function mergeBookmarkTagsForImport(tags: unknown): Record<string, string> {
    const current = DBState.db.bookmarkTags ?? []
    const byId = new Map(current.map(tag => [tag.id, tag]))
    const added: PresetTag[] = []
    const idMap: Record<string, string> = {}
    for (const tag of Array.isArray(tags) ? tags : []) {
        const sourceId = typeof tag?.id === 'string' ? tag.id.trim() : ''
        const name = typeof tag?.name === 'string' ? tag.name.trim() : ''
        if (!sourceId || !name || idMap[sourceId]) continue
        const existing = byId.get(sourceId)
        const id = existing && existing.name !== name ? createEntityId() : sourceId
        if (!byId.has(id)) {
            const next = { id, name }
            byId.set(id, next)
            added.push(next)
        }
        idMap[sourceId] = id
    }
    if (added.length) DBState.db.bookmarkTags = [...current, ...added]
    return idMap
}

export async function prepareBookmarkExport(characterId: string, chats: Chat[]) {
    const compatibility = await forageStorage.realStorage.fetchBookmarkCompatibility(
        chats.map(chat => ({ characterId, chatId: chat.id })),
    )
    const compatibilityByChat = new Map(
        compatibility.entries.map(entry => [entry.chatId, entry.data]),
    )
    const usedTagIds = new Set(compatibility.entries.flatMap(entry =>
        Object.values(entry.data.bookmarkTagIds ?? {}).flat()))
    return {
        compatible: (chat: Chat) => applyBookmarkCompatibility(chat, compatibilityByChat.get(chat.id)),
        tags: (DBState.db.bookmarkTags ?? []).filter(tag => usedTagIds.has(tag.id)),
    }
}

export async function prepareBookmarkCompatibleChats(
    characterId: string,
    chats: Chat[],
): Promise<{ chats: Chat[], tags: PresetTag[] }> {
    const { compatible, tags } = await prepareBookmarkExport(characterId, chats)
    return { chats: chats.map(chat => compatible($state.snapshot(chat))), tags }
}

export async function finalizeImportedBookmarks(chats: Chat[]): Promise<void> {
    chats.forEach(stripBookmarkCompatibility)
    await refreshBookmarkCatalog()
}
