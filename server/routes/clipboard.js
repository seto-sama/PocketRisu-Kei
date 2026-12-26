import { CLIPBOARD_TEXT_LIMIT } from '../clipboardStore.js'

export function installClipboardRoutes(
  app,
  { authenticated, clipboardStore, isPrivacyGuardActive, writable, broadcastClipboardInvalidated },
) {
  const path = '/api/clipboard'
  const scope = () => ({ guarded: isPrivacyGuardActive() })

  function respondChanged(req, res) {
    broadcastClipboardInvalidated(req)
    res.json(clipboardStore.list(scope()))
  }
  app.get(path, authenticated, (_req, res) => res.json(clipboardStore.list(scope())))
  app.post(path, writable, (req, res) => {
    const text = req.body?.text
    if (typeof text !== 'string' || !text) return res.status(400).json({ error: 'Clipboard text is required' })
    if (text.length > CLIPBOARD_TEXT_LIMIT) return res.status(413).json({ error: 'Clipboard text is too large' })
    // Another device may enable the guard between copy and POST.
    clipboardStore.add(text, { guarded: isPrivacyGuardActive() && req.body.copiedUnderGuard === true })
    respondChanged(req, res)
  })
  app.patch(`${path}/:id`, writable, (req, res) => {
    if (!clipboardStore.setPinned(req.params.id, req.body?.pinned === true, scope())) {
      return res.status(404).json({ error: 'Clipboard entry not found' })
    }
    respondChanged(req, res)
  })
  app.delete(`${path}/:id`, writable, (req, res) => {
    clipboardStore.remove(req.params.id, scope())
    respondChanged(req, res)
  })
  app.delete(path, writable, (req, res) => {
    clipboardStore.clearUnpinned(scope())
    respondChanged(req, res)
  })
}
