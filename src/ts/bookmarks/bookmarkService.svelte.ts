import { navigateToChatMessage } from '../chatMessageNavigation'
import { forageStorage } from '../storage/autoStorage'
import { ensureChatHydrated } from '../storage/chatStorage'
import type { PresetTag } from '../preset/tags'
import type { Chat, Database } from '../storage/database.svelte'
import { DBState } from '../stores.svelte'
import { applyBookmarkCompatibility, stripBookmarkCompatibility } from './bookmarkData'
import type {
    BookmarkCatalog,
    BookmarkTarget,
    GlobalBookmarkEntry,
} from './bookmarkTypes'

const emptyCatalog: BookmarkCatalog = { revision: 0, tags: [], entries: [] }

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

export async function replaceBookmarkTags(tags: PresetTag[]): Promise<void> {
    installCatalog(await forageStorage.realStorage.replaceBookmarkTags(tags))
}

export async function mergeBookmarkTagsForImport(
    tags: unknown,
): Promise<Record<string, string>> {
    const result = await forageStorage.realStorage.mergeBookmarkTags(tags)
    installCatalog(result.catalog)
    return result.idMap
}

export async function prepareBookmarkCompatibleChats(
    characterId: string,
    chats: Chat[],
): Promise<{ chats: Chat[], tags: PresetTag[] }> {
    const compatibility = await forageStorage.realStorage.fetchBookmarkCompatibility(
        chats.map(chat => ({ characterId, chatId: chat.id })),
    )
    const compatibilityByChat = new Map(
        compatibility.entries.map(entry => [entry.chatId, entry.data]),
    )
    return {
        chats: chats.map(chat =>
            applyBookmarkCompatibility(chat, compatibilityByChat.get(chat.id))),
        tags: compatibility.tags,
    }
}

export async function finalizeImportedBookmarks(chats: Chat[]): Promise<void> {
    chats.forEach(stripBookmarkCompatibility)
    await refreshBookmarkCatalog()
}

type BookmarkLocation = Pick<GlobalBookmarkEntry, 'characterId' | 'chatId' | 'messageId'>

function locateBookmark(db: Database, target: BookmarkLocation) {
    const character = db.characters.find(character => character?.chaId === target.characterId && !character.trashTime)
    if (!character) return null
    const chatIndex = character.chats.findIndex(chat => chat?.id === target.chatId)
    if (chatIndex < 0) return null
    return { character, chatIndex }
}

export async function navigateToBookmark(target: BookmarkLocation): Promise<boolean> {
    const location = locateBookmark(DBState.db, target)
    if (!location) return false
    const chat = await ensureChatHydrated(location.character, location.chatIndex)
    if (!chat) return false
    const messageIndex = chat.message.findIndex(message => message?.chatId === target.messageId)
    if (messageIndex < 0) return false

    return navigateToChatMessage({
        characterId: target.characterId,
        chatIndex: location.chatIndex,
        messageIndex,
        messageId: target.messageId,
        exact: false,
    })
}
