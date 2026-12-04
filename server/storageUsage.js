import fs from 'node:fs/promises';
import path from 'node:path';

const TABLE_CATEGORIES = new Map([
    ...['characters', 'chats', 'messages', 'bookmarks', 'bookmark_meta', 'bookmark_tags', 'bookmark_tag_bindings',
        'root_fields', 'presets', 'modules', 'plugins', 'personas', 'data_state', 'data_migrations', 'keiboard']
        .map(table => [table, 'mainData']),
    ['plugin_storage', 'pluginData'],
    ...['skeletons', 'skeleton_sizes', 'ossuary_stats', 'bookmark_snapshots'].map(table => [table, 'snapshots']),
]);

const KV_CATEGORIES = [
    ['assets', 'assets/*'],
    ['inlays', 'inlay*'],
    ['hypaCache', 'cache/hypa-vector/*'],
    ['translationCache', 'cache/llm-translate/*'],
    ['snapshots', 'database/dbbackup-*'],
];
// Aggregate all key-prefix totals in one pass without grouping rows.
const KV_CONTENT_SQL = `SELECT ${KV_CATEGORIES.map(([category, pattern]) =>
    `COALESCE(SUM(CASE WHEN key GLOB '${pattern}' THEN LENGTH(value) END), 0) AS ${category}`).join(', ')},
    COALESCE(SUM(LENGTH(value)), 0) AS total FROM kv`;

const LOG_FILES = ['system-logs.db', 'request-metadata.db', 'request-script.db'];

// kv and bones are mostly overflow pages, which dbstat would walk one by one.
const BULK_TABLES = ['kv', 'bones'];

function measureDatabasePages(db) {
    const bytes = {};
    const add = (category, n) => { if (n > 0) bytes[category] = (bytes[category] ?? 0) + n; };
    const objects = db.prepare(`
        SELECT name, tbl_name FROM sqlite_schema
        WHERE type IN ('table', 'index') AND tbl_name NOT IN (${BULK_TABLES.map(() => '?').join(', ')})
    `).all(...BULK_TABLES);
    const pageBytes = db.prepare("SELECT COALESCE(SUM(pgsize), 0) AS n FROM dbstat('main', 1) WHERE name = ?");
    let measured = 0;
    for (const { name, tbl_name: table } of [...objects, { name: 'sqlite_schema', tbl_name: '' }]) {
        const { n } = pageBytes.get(name);
        add(TABLE_CATEGORIES.get(table) ?? 'other', n);
        measured += n;
    }

    const { page_count: pageCount, page_size: pageSize, freelist_count: freePages } = db.prepare(
        'SELECT * FROM pragma_page_count, pragma_page_size, pragma_freelist_count',
    ).get();
    add('reclaimable', freePages * pageSize);

    // Estimate kv/bones page shares by payload size; assign unclassified bytes and rounding to other.
    const bulkBytes = (pageCount - freePages) * pageSize - measured;
    const kvContent = db.prepare(KV_CONTENT_SQL).get();
    const chunkBytes = objects.some(row => row.name === 'ossuary_stats')
        ? db.prepare('SELECT chunk_bytes FROM ossuary_stats WHERE id = 1').get()?.chunk_bytes ?? 0
        : 0;
    const contentTotal = kvContent.total + chunkBytes;
    let assigned = 0;
    for (const [category, content] of [...KV_CATEGORIES.map(([category]) => [category, kvContent[category]]), ['snapshots', chunkBytes]]) {
        if (contentTotal === 0) break;
        const share = Math.floor(bulkBytes * content / contentTotal);
        add(category, share);
        assigned += share;
    }
    add('other', bulkBytes - assigned);
    return bytes;
}

// Count bytes by top-level save/ entry, skipping unreadable entries and symlinks.
async function measureSaveTree(saveDir, { exclude } = {}) {
    const root = path.resolve(saveDir);
    const skip = exclude && path.resolve(exclude);
    const sizes = new Map();
    async function walk(dir) {
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        await Promise.all(entries.map(async entry => {
            const file = path.join(dir, entry.name);
            if (file === skip) return;
            if (entry.isDirectory()) return walk(file);
            if (!entry.isFile()) return;
            const size = (await fs.stat(file).catch(() => null))?.size ?? 0;
            const top = path.relative(root, file).split(path.sep)[0];
            sizes.set(top, (sizes.get(top) ?? 0) + size);
        }));
    }
    await walk(root);
    return sizes;
}

const sumEntries = (sizes, names) => names.reduce((sum, name) => sum + (sizes.get(name) ?? 0), 0);
const sqliteFiles = name => [name, `${name}-wal`, `${name}-shm`];

function categorizeSaveTree(sizes) {
    const database = sumEntries(sizes, sqliteFiles('risuai.db'));
    const inlays = sumEntries(sizes, ['inlays']);
    const logs = sumEntries(sizes, [...LOG_FILES.flatMap(sqliteFiles), 'revenant']);
    const drive = sumEntries(sizes, ['drive', 'drive-trash.json']);
    const total = sumEntries(sizes, [...sizes.keys()]);
    return { database, inlays, logs, drive, other: total - database - inlays - logs - drive };
}

export { measureDatabasePages, measureSaveTree, categorizeSaveTree };
