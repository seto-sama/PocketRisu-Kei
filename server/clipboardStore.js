import { randomUUID } from 'node:crypto'
import { withTransaction } from './sqlite.js'

const CLIPBOARD_HISTORY_LIMIT = 50
export const CLIPBOARD_TEXT_LIMIT = 200_000

export function createClipboardStore(db) {
  db.exec(`
        CREATE TABLE IF NOT EXISTS keiboard (
            id TEXT PRIMARY KEY,
            text TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            guard_visible INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_keiboard_created ON keiboard(created_at);
    `)
  const sql = db.createTagStore()
  let lastCreatedAt = 0
  // Preserve copy order within a millisecond.
  const nextCreatedAt = () => (lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1))

  function list({ guarded = false } = {}) {
    const rows = sql.all`
        SELECT id, text, created_at AS createdAt, pinned FROM keiboard
        WHERE guard_visible >= ${Number(guarded)} ORDER BY created_at DESC`
    return { entries: rows.map(row => ({ ...row, pinned: row.pinned === 1 })) }
  }
  const pruneHistory = () => sql.run`
        DELETE FROM keiboard WHERE id IN (
            SELECT id FROM keiboard WHERE pinned = 0
            ORDER BY created_at DESC LIMIT -1 OFFSET ${CLIPBOARD_HISTORY_LIMIT})`

  function add(text, { guarded = false } = {}) {
    withTransaction(db, () => {
      const createdAt = nextCreatedAt()
      sql.run`
                INSERT INTO keiboard(id, text, created_at, guard_visible)
                VALUES (${randomUUID()}, ${text}, ${createdAt}, ${Number(guarded)})
                ON CONFLICT(text) DO UPDATE SET created_at = excluded.created_at,
                    guard_visible = MAX(guard_visible, excluded.guard_visible)`
      pruneHistory()
    })
  }

  // Unpinning can put history over the limit.
  const setPinned = (id, pinned, { guarded = false } = {}) =>
    withTransaction(db, () => {
      const changed =
        sql.run`
            UPDATE keiboard SET pinned = ${Number(pinned)}
            WHERE id = ${id} AND guard_visible >= ${Number(guarded)}`.changes > 0
      if (changed && !pinned) pruneHistory()
      return changed
    })
  const remove = (id, { guarded = false } = {}) =>
    sql.run`
        DELETE FROM keiboard WHERE id = ${id} AND guard_visible >= ${Number(guarded)}`.changes > 0
  const clearUnpinned = ({ guarded = false } = {}) => {
    sql.run`DELETE FROM keiboard WHERE pinned = 0 AND guard_visible >= ${Number(guarded)}`
  }
  return { list, add, setPinned, remove, clearUnpinned }
}
