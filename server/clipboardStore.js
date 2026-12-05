import { randomUUID } from 'node:crypto';
import { withTransaction } from './sqlite.js';

const CLIPBOARD_HISTORY_LIMIT = 50;
const CLIPBOARD_TEXT_LIMIT = 200_000;

function createClipboardStore(db) {
    // `guard_visible` keeps text copied under the privacy guard listable there.
    db.exec(`
        CREATE TABLE IF NOT EXISTS keiboard (
            id TEXT PRIMARY KEY,
            text TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            guard_visible INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_keiboard_created ON keiboard(created_at);
    `);
    const sql = db.createTagStore();
    let lastCreatedAt = 0;
    // Strictly increasing so two copies in the same millisecond keep their order.
    const nextCreatedAt = () => (lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1));

    function list({ guarded = false } = {}) {
        const rows = guarded
            ? sql.all`SELECT * FROM keiboard WHERE guard_visible = 1 ORDER BY created_at DESC`
            : sql.all`SELECT * FROM keiboard ORDER BY created_at DESC`;
        return {
            entries: rows.map(row => ({
                id: row.id, text: row.text, createdAt: row.created_at, pinned: row.pinned === 1,
            })),
        };
    }

    const pruneHistory = () => sql.run`
        DELETE FROM keiboard WHERE id IN (
            SELECT id FROM keiboard WHERE pinned = 0
            ORDER BY created_at DESC LIMIT -1 OFFSET ${CLIPBOARD_HISTORY_LIMIT})`;

    function add(text, { guarded = false } = {}) {
        withTransaction(db, () => {
            const createdAt = nextCreatedAt();
            const visible = guarded ? 1 : 0;
            sql.run`
                INSERT INTO keiboard(id, text, created_at, guard_visible)
                VALUES (${randomUUID()}, ${text}, ${createdAt}, ${visible})
                ON CONFLICT(text) DO UPDATE SET created_at = excluded.created_at,
                    guard_visible = MAX(guard_visible, excluded.guard_visible)`;
            pruneHistory();
        });
    }

    // Under the guard, mutations reach only the entries the guarded list shows.
    const minVisible = guarded => (guarded ? 1 : 0);
    // Unpinning can push the unpinned history past its cap, so it prunes like a copy does.
    const setPinned = (id, pinned, { guarded = false } = {}) => withTransaction(db, () => {
        const changed = sql.run`
            UPDATE keiboard SET pinned = ${pinned ? 1 : 0}
            WHERE id = ${id} AND guard_visible >= ${minVisible(guarded)}`.changes > 0;
        if (changed && !pinned) pruneHistory();
        return changed;
    });
    const remove = (id, { guarded = false } = {}) => sql.run`
        DELETE FROM keiboard WHERE id = ${id} AND guard_visible >= ${minVisible(guarded)}`.changes > 0;
    const clearUnpinned = ({ guarded = false } = {}) => {
        sql.run`DELETE FROM keiboard WHERE pinned = 0 AND guard_visible >= ${minVisible(guarded)}`;
    };

    return { list, add, setPinned, remove, clearUnpinned };
}

export { createClipboardStore, CLIPBOARD_HISTORY_LIMIT, CLIPBOARD_TEXT_LIMIT };
