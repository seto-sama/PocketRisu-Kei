import { pipeline } from 'node:stream/promises'
import { setImmediate } from 'node:timers/promises'
import { chatProjectionBatchSize, chatProjections } from '../../shared/chatProjections.mjs'
import { createHiddenChatFilter, filterHiddenFolders } from '../privacyGuardFilter.js'
import { CanonicalChatCommitError } from '../chatStore.js'
import { searchMessages } from '../messageSearch.js'
import { codes, sendApiError } from '../utils/apiErrors.js'

function installChatsRoutes(
  app,
  {
    checkAuth,
    ensureCanonicalStorage,
    isPrivacyGuardActive,
    appDataStore,
    kvPage,
    requireSyncClientId,
    canonicalChatService,
    getSyncClientIdFromRequest,
  },
) {
  const sendChatNotFound = res => sendApiError(res, 404, codes.CHAT_NOT_FOUND)
  const hiddenChatFilter = () =>
    isPrivacyGuardActive() ? createHiddenChatFilter(appDataStore.exportFolderProjection()) : null

  async function chatBatch(req, res, next) {
    if (!(await checkAuth(req, res))) return
    const targets = req.body?.targets
    if (
      !Array.isArray(targets) ||
      !targets.length ||
      targets.length > chatProjectionBatchSize ||
      targets.some(t => typeof t?.chaId !== 'string' || !t.chaId || typeof t.chatId !== 'string' || !t.chatId)
    ) {
      return res.status(400).json({ error: 'Invalid chat targets' })
    }
    await ensureCanonicalStorage()
    const hidden = hiddenChatFilter()
    if (hidden && targets.some(({ chaId, chatId }) => hidden(chaId, chatId))) return sendChatNotFound(res)
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  }
  app.post('/api/chat-content/export', chatBatch, async (req, res) => {
    const { targets } = req.body
    if (targets.some(({ chaId, chatId }) => !appDataStore.hasChat(chaId, chatId))) return sendChatNotFound(res)
    async function* rows() {
      for (const { chaId, chatId } of targets) {
        const state = appDataStore.getChatState(chaId, chatId)
        if (!state) throw new Error('Chat removed during export')
        yield JSON.stringify(state.chat) + '\n'
        await setImmediate()
      }
    }
    res.type('application/x-ndjson')
    await pipeline(rows(), res)
  })
  app.post('/api/chat-content/project', chatBatch, (req, res) => {
    const { field, targets } = req.body
    if (typeof field !== 'string' || !Object.hasOwn(chatProjections, field)) {
      return res.status(400).json({ error: 'Invalid chat projection' })
    }
    const results = []
    for (const { chaId, chatId } of targets) {
      const row = appDataStore.getChatProjection(chaId, chatId, field)
      if (row === undefined) return sendChatNotFound(res)
      results.push(row)
    }
    res.json(results)
  })
  // POST keeps the searched text out of URLs and access logs.
  app.post('/api/chat-content/search', async (req, res) => {
    if (!(await checkAuth(req, res))) return
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : ''
    if (query.length < 2 || query.length > 200) return res.status(400).json({ error: 'Invalid search text' })
    await ensureCanonicalStorage()
    const projection = appDataStore.exportFolderProjection()
    const guarded = isPrivacyGuardActive()
    const { characters } = guarded ? filterHiddenFolders(projection) : projection
    const translated = appDataStore.getRootValue('translator') && appDataStore.getRootValue('translatorType') === 'llm'
    const result = await searchMessages(appDataStore, characters, query, {
      kvPage: translated ? kvPage : undefined,
      exactTranslations: guarded,
      isCancelled: () => res.destroyed,
    })
    if (res.destroyed) return
    // The guard may have changed while the search was yielding.
    const hidden = hiddenChatFilter()
    res.setHeader('Cache-Control', 'private, no-store')
    if (hidden && !guarded) return res.json({ hits: [], more: false })
    if (hidden) result.hits = result.hits.filter(hit => !hidden(hit.characterId, hit.chatId))
    res.json(result)
  })
  app.get('/api/chat-content/:chaId/:chatId', async (req, res) => {
    if (!(await checkAuth(req, res))) return
    const { chaId, chatId } = req.params
    await ensureCanonicalStorage()
    if (hiddenChatFilter()?.(chaId, chatId)) return sendChatNotFound(res)
    res.setHeader('Cache-Control', 'private, no-store')
    if (req.query.tail !== undefined) {
      const count = Number(req.query.tail)
      if (!Number.isSafeInteger(count) || count < 1) {
        return res.status(400).json({ error: 'tail must be a positive integer' })
      }
      const tail = appDataStore.getChatTailBody(chaId, chatId, count)
      if (!tail) return sendChatNotFound(res)
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader('x-chat-message-offset', String(tail.offset))
      return res.send(tail.body)
    }
    const baseRevision = req.get('x-chat-base-revision')
    const baseEpoch = req.get('x-chat-base-epoch')
    const current = appDataStore.getChatReadBody(
      chaId,
      chatId,
      baseRevision !== undefined && baseEpoch ? { revision: Number(baseRevision), epoch: baseEpoch } : undefined,
    )
    if (!current) return sendChatNotFound(res)
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('x-chat-etag', current.etag)
    res.setHeader('x-chat-sync-revision', String(current.sync.revision))
    res.setHeader('x-chat-sync-epoch', current.sync.epoch)
    if (current.delta) res.setHeader('x-chat-delta', '1')
    res.send(current.body)
  })
  app.patch('/api/chat-content/:chaId/:chatId', async (req, res, next) => {
    if (!(await checkAuth(req, res))) return
    if (!requireSyncClientId(req, res)) return
    try {
      const { chaId, chatId } = req.params
      const changes = req.body?.changes
      if (!Array.isArray(changes)) return res.status(400).json({ error: 'Chat changes required' })
      if (hiddenChatFilter()?.(chaId, chatId)) return sendChatNotFound(res)
      const commit = await canonicalChatService.commitDelta({
        characterId: chaId,
        chatId,
        changes,
        originClientId: getSyncClientIdFromRequest(req),
      })
      res.json({ success: true, etag: commit.etag })
    } catch (error) {
      if (error instanceof CanonicalChatCommitError) {
        return res.status(error.httpStatus).json({
          error: error.message,
          ...(error.currentEtag ? { currentEtag: error.currentEtag } : {}),
          ...(error.conflicts ? { conflicts: error.conflicts } : {}),
          ...(error.code ? { code: error.code } : {}),
        })
      }
      next(error)
    }
  })
}

export { installChatsRoutes }
