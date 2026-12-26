import { createProgressiveJson } from '../utils/progressiveJson.js'

function installBackupStateRoutes(
  app,
  { snapshots, backupSettings, authenticated, writable, broadcastDatabaseInvalidated, broadcastBookmarksInvalidated },
) {
  app.get('/api/backup/settings', authenticated, (req, res) =>
    res.json(req.query.scope === 'policy' ? backupSettings.readPolicy() : backupSettings.read()),
  )
  app.patch('/api/backup/settings', writable, async (req, res) => res.json(await backupSettings.patch(req.body)))
  app.get('/api/backup/snapshots', authenticated, async (req, res) => {
    const output = createProgressiveJson(req, res)
    try {
      const entries = []
      for (const snapshot of snapshots.list(req.query.kind)) {
        entries.push(snapshot)
        if (!(await output.update({ snapshots: [snapshot] }))) return
      }
      output.finish({ snapshots: entries })
    } catch (error) {
      output.fail(error)
    }
  })
  app.post('/api/backup/snapshots', writable, async (req, res) =>
    res.json({ snapshot: await snapshots.create(req.body?.note) }),
  )
  app.delete('/api/backup/snapshots/:kind/:id', writable, async (req, res) => {
    await snapshots.remove(req.params.kind, req.params.id)
    res.json({ ok: true })
  })
  app.patch('/api/backup/snapshots/:kind/:id', writable, async (req, res) => {
    if (typeof req.body?.note !== 'string') return res.status(400).json({ error: 'A note is required' })
    res.json({ snapshot: await snapshots.setNote(req.params.kind, req.params.id, req.body.note) })
  })
  app.post('/api/backup/snapshots/:kind/:id/restore', writable, async (req, res) => {
    await snapshots.restore(req.params.kind, req.params.id)
    broadcastDatabaseInvalidated(req, { allChats: true })
    broadcastBookmarksInvalidated(req)
    res.json({ ok: true })
  })
}

export { installBackupStateRoutes }
