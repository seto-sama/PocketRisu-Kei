import { filterHiddenFolders } from '../privacyGuardFilter.js'
import { chatKey } from '../../shared/chatShape.mjs'
import { codes, sendApiError } from '../utils/apiErrors.js'

function installBookmarksRoutes(
  app,
  {
    isPrivacyGuardActive,
    ensureCanonicalStorage,
    appDataStore,
    checkAuth,
    bookmarkStore,
    requireSyncClientId,
    loadCanonicalChat,
    broadcastBookmarksInvalidated,
  },
) {
  const BOOKMARKS_API_PATH = '/api/bookmarks'
  const sendBookmarkNotFound = res => sendApiError(res, 404, codes.BOOKMARK_NOT_FOUND)

  async function visibleBookmarkChatKeys() {
    if (!isPrivacyGuardActive()) return null
    await ensureCanonicalStorage()
    if (!appDataStore.getState().initialized) return new Set()
    const visibleDatabase = filterHiddenFolders(appDataStore.exportFolderProjection())
    const visible = new Set()
    for (const character of visibleDatabase?.characters ?? []) {
      for (const chat of character?.chats ?? []) {
        if (character?.chaId && chat?.id) visible.add(chatKey(character.chaId, chat.id))
      }
    }
    return visible
  }

  function isVisibleBookmarkTarget(visible, characterId, chatId) {
    return !visible || visible.has(chatKey(characterId, chatId))
  }

  function filterBookmarkCatalogForVisibleChats(catalog, visible) {
    if (!visible) return catalog
    return {
      ...catalog,
      entries: catalog.entries.filter(entry => isVisibleBookmarkTarget(visible, entry.characterId, entry.chatId)),
    }
  }
  app.get(BOOKMARKS_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    await ensureCanonicalStorage()
    const visible = await visibleBookmarkChatKeys()
    res.json(filterBookmarkCatalogForVisibleChats(bookmarkStore.catalog(), visible))
  })
  app.put(BOOKMARKS_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    if (!requireSyncClientId(req, res)) return
    const { characterId, chatId, messageId, name, tagIds } = req.body ?? {}
    const visible = await visibleBookmarkChatKeys()
    if (!isVisibleBookmarkTarget(visible, characterId, chatId)) return sendBookmarkNotFound(res)
    const chat = (await loadCanonicalChat(characterId, chatId))?.chat
    const message = chat?.message?.find(value => value?.chatId === messageId)
    if (!message) return sendBookmarkNotFound(res)
    bookmarkStore.upsertBookmarkEntry({ characterId, chatId, messageId, name, preview: message.data, tagIds })
    broadcastBookmarksInvalidated(req)
    res.json(filterBookmarkCatalogForVisibleChats(bookmarkStore.catalog(), visible))
  })
  app.patch(BOOKMARKS_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    if (!requireSyncClientId(req, res)) return
    await ensureCanonicalStorage()
    const { characterId, chatId, messageId } = req.body ?? {}
    const visible = await visibleBookmarkChatKeys()
    if (!isVisibleBookmarkTarget(visible, characterId, chatId)) return sendBookmarkNotFound(res)
    if (!bookmarkStore.patchBookmarkEntry({ characterId, chatId, messageId }, req.body)) {
      return sendBookmarkNotFound(res)
    }
    broadcastBookmarksInvalidated(req)
    res.json(filterBookmarkCatalogForVisibleChats(bookmarkStore.catalog(), visible))
  })
  app.delete(BOOKMARKS_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    if (!requireSyncClientId(req, res)) return
    await ensureCanonicalStorage()
    const { characterId, chatId, messageId } = req.body ?? {}
    const visible = await visibleBookmarkChatKeys()
    if (!isVisibleBookmarkTarget(visible, characterId, chatId)) return sendBookmarkNotFound(res)
    if (!bookmarkStore.removeBookmarkEntry({ characterId, chatId, messageId })) return sendBookmarkNotFound(res)
    broadcastBookmarksInvalidated(req)
    res.json(filterBookmarkCatalogForVisibleChats(bookmarkStore.catalog(), visible))
  })
  app.post(`${BOOKMARKS_API_PATH}/compatibility`, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    await ensureCanonicalStorage()
    const targets = Array.isArray(req.body?.targets) ? req.body.targets : null
    if (!targets) return res.status(400).json({ error: 'Invalid bookmark targets' })
    const visible = await visibleBookmarkChatKeys()
    res.json(
      bookmarkStore.compatibilityForTargets(
        targets.filter(
          target =>
            target?.characterId && target.chatId && isVisibleBookmarkTarget(visible, target.characterId, target.chatId),
        ),
      ),
    )
  })
}

export { installBookmarksRoutes }
