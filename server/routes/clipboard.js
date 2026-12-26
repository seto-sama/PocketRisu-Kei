import { CLIPBOARD_TEXT_LIMIT } from '../clipboardStore.js'

function installClipboardRoutes(
  app,
  { authenticated, clipboardStore, isPrivacyGuardActive, writable, broadcastClipboardInvalidated },
) {
  const CLIPBOARD_API_PATH = '/api/clipboard'
  const scope = () => ({ guarded: isPrivacyGuardActive() })

  function respondChanged(req, res) {
    broadcastClipboardInvalidated(req)
    res.json(clipboardStore.list(scope()))
  }
  app.get(CLIPBOARD_API_PATH, authenticated, async (req, res) => {
    res.json(clipboardStore.list(scope()))
  })
  app.post(CLIPBOARD_API_PATH, writable, async (req, res) => {
    const text = req.body?.text
    if (typeof text !== 'string' || !text) return res.status(400).json({ error: 'Clipboard text is required' })
    if (text.length > CLIPBOARD_TEXT_LIMIT) return res.status(413).json({ error: 'Clipboard text is too large' })
    // Preserve copy-time visibility; another device may enable the guard before this POST arrives.
    clipboardStore.add(text, { guarded: isPrivacyGuardActive() && req.body?.copiedUnderGuard === true })
    respondChanged(req, res)
  })
  app.patch(`${CLIPBOARD_API_PATH}/:id`, writable, async (req, res) => {
    if (!clipboardStore.setPinned(req.params.id, req.body?.pinned === true, scope())) {
      return res.status(404).json({ error: 'Clipboard entry not found' })
    }
    respondChanged(req, res)
  })
  app.delete(`${CLIPBOARD_API_PATH}/:id`, writable, async (req, res) => {
    clipboardStore.remove(req.params.id, scope())
    respondChanged(req, res)
  })
  app.delete(CLIPBOARD_API_PATH, writable, async (req, res) => {
    clipboardStore.clearUnpinned(scope())
    respondChanged(req, res)
  })
}

export { installClipboardRoutes }
