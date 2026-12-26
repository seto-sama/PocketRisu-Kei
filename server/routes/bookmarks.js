import { filterHiddenFolders } from '../privacyGuardFilter.js'
import { chatKey } from '../../shared/chatShape.mjs'
import { codes, sendApiError } from '../utils/apiErrors.js'

export function installBookmarksRoutes(
  app,
  { isPrivacyGuardActive, appDataStore, authenticated, writable, broadcastBookmarksInvalidated },
) {
  const path = '/api/bookmarks'
  const { bookmarkStore } = appDataStore

  function visibilityFilter() {
    if (!isPrivacyGuardActive()) return () => true
    const { characters } = filterHiddenFolders(appDataStore.exportFolderProjection())
    const visible = new Set()
    for (const character of characters) {
      for (const chat of character.chats) visible.add(chatKey(character.chaId, chat.id))
    }
    return ({ characterId, chatId }) => visible.has(chatKey(characterId, chatId))
  }

  function catalog(visible) {
    const { revision, entries } = bookmarkStore.catalog({ includeMessageIndex: true })
    return { revision, entries: entries.filter(visible) }
  }

  const validId = id => typeof id === 'string' && id.length > 0
  const validChat = target => validId(target?.characterId) && validId(target.chatId)
  const write = operation => (req, res) => {
    const target = req.body
    const visible = visibilityFilter()
    if (!validChat(target) || !validId(target.messageId) || !visible(target) || !operation(target)) {
      return sendApiError(res, 404, codes.BOOKMARK_NOT_FOUND)
    }
    broadcastBookmarksInvalidated(req)
    res.json(catalog(visible))
  }

  app.get(path, authenticated, (_req, res) => res.json(catalog(visibilityFilter())))
  app.put(
    path,
    writable,
    write(target => {
      const { characterId, chatId, messageId } = target
      const message = appDataStore.getChatMessage(characterId, chatId, messageId)
      return message && bookmarkStore.upsertBookmarkEntry({ ...target, preview: message.data })
    }),
  )
  app.patch(path, writable, write(bookmarkStore.patchBookmarkEntry))
  app.delete(path, writable, write(bookmarkStore.removeBookmarkEntry))
  app.post(`${path}/compatibility`, authenticated, (req, res) => {
    const targets = req.body?.targets
    if (!Array.isArray(targets)) return res.status(400).json({ error: 'Invalid bookmark targets' })
    const visible = visibilityFilter()
    res.json(bookmarkStore.compatibilityForTargets(targets.filter(t => validChat(t) && visible(t))))
  })
}
