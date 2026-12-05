import { textSearchCondition, textSearchNeedle, withTransaction } from '../sqlite.js';
import { systemDb as db } from './logDatabases.js';
import { debuglog } from 'node:util';

const MAX_ROWS = 5000;
const MAX_DESCRIPTION_BYTES = 10 * 1024;
const MAX_BATCH_SIZE = 1000;
// Rotating in batches amortizes the DELETE cost.
const ROTATE_EVERY_N_ROWS = 100;

const sql = db.createTagStore();

// Captured by console/error hooks rather than logger calls; kept in sync with SystemLogsPanel.svelte by hand.
const BACKGROUND_SOURCES = ['console', 'uncaught', 'promise', 'express'];

// Order matters: specific patterns must run before the generic ones they overlap.
const MASK_PATTERNS = [
    { re: /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, replacement: '[REDACTED_JWT]' },
    { re: /"((?:x-)?api[-_]?key)"\s*:\s*"[^"]*"/gi, replacement: '"$1":"[REDACTED_API_KEY]"' },
    { re: /"authorization"\s*:\s*"[^"]*"/gi, replacement: '"authorization":"[REDACTED_TOKEN]"' },
    { re: /Bearer\s+[A-Za-z0-9_.\-+/=]{10,}/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
    { re: /(Authorization\s*[:=]\s*)[^\s,;)}{]+/gi, replacement: '$1[REDACTED_TOKEN]' },
    { re: /((?:x-)?api[-_]?key\s*[:=]\s*)['"]?[^'"\s,;)}{]+/gi, replacement: '$1[REDACTED_API_KEY]' },
    { re: /sk-ant-[A-Za-z0-9_\-]{20,}/g, replacement: '[REDACTED_API_KEY]' },
    { re: /AIza[0-9A-Za-z_\-]{35}/g, replacement: '[REDACTED_API_KEY]' },
    { re: /sk-[A-Za-z0-9_\-]{20,}/g, replacement: '[REDACTED_API_KEY]' },
];

function maskSensitive(value) {
    if (typeof value !== 'string') return value;
    let out = value;
    for (const { re, replacement } of MASK_PATTERNS) {
        out = out.replace(re, replacement);
    }
    return out;
}

function truncate(value, maxBytes) {
    if (typeof value !== 'string') return value;
    if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
    const buf = Buffer.from(value, 'utf8').subarray(0, maxBytes);
    return buf.toString('utf8') + '...[truncated]';
}

function insertEntry(entry) {
    const timestamp = typeof entry.timestamp === 'number' ? entry.timestamp : Date.now();
    const level = ['error', 'warning', 'info'].includes(entry.level) ? entry.level : 'info';
    const origin = entry.origin === 'server' ? 'server' : 'client';
    const message = maskSensitive(String(entry.message ?? '')).slice(0, 1000);
    const description = entry.description != null
        ? truncate(maskSensitive(String(entry.description)), MAX_DESCRIPTION_BYTES)
        : null;
    const source = entry.source ? String(entry.source).slice(0, 64) : null;
    const count = Number.isInteger(entry.count) && entry.count > 0 ? entry.count : 1;
    const platform = entry.platform ? String(entry.platform).slice(0, 128) : null;
    const clientId = entry.clientId ? String(entry.clientId).slice(0, 64) : null;
    const userAgent = entry.userAgent ? String(entry.userAgent).slice(0, 512) : null;

    sql.run`
        INSERT INTO logs
            (timestamp, level, origin, message, description, source, count, platform, client_id, user_agent)
        VALUES (${timestamp}, ${level}, ${origin}, ${message}, ${description}, ${source}, ${count},
            ${platform}, ${clientId}, ${userAgent})
    `;
}

let insertedSinceRotate = 0;

function addLog(entry) {
    addLogBatch([entry]);
}

function addLogBatch(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    const capped = entries.length > MAX_BATCH_SIZE
        ? entries.slice(entries.length - MAX_BATCH_SIZE)
        : entries;
    withTransaction(db, () => capped.forEach(insertEntry));
    insertedSinceRotate += capped.length;
    maybeRotate();
    return capped.length;
}

function maybeRotate() {
    if (insertedSinceRotate < ROTATE_EVERY_N_ROWS) return;
    insertedSinceRotate = 0;
    sql.run`DELETE FROM logs WHERE id NOT IN (SELECT id FROM logs ORDER BY id DESC LIMIT ${MAX_ROWS})`;
}

function deleteLog(id) {
    return sql.run`DELETE FROM logs WHERE id = ${id}`.changes === 1;
}

// OS label only: the hostname can be the user's real device name, leaked in shared logs.
function nodePlatformLabel() {
    switch (process.platform) {
        case 'darwin':  return 'macOS';
        case 'linux':   return 'Linux';
        case 'win32':   return 'Windows';
        case 'android': return 'Android';
        case 'freebsd': return 'FreeBSD';
        case 'openbsd': return 'OpenBSD';
        default:        return process.platform;
    }
}
const serverPlatform = `Node · ${nodePlatformLabel()}`;

// Older rows leaked the hostname as `Node · <hostname>`; normalize them.
sql.run`UPDATE logs SET platform = ${serverPlatform} WHERE platform LIKE 'Node · %' AND platform != ${serverPlatform}`;

function formatErrorWithCause(err) {
    // Walk the cause chain so context survives when a caller logs the outer error instead of err.cause.
    let out = err.stack || err.message || String(err);
    let seen = new Set([err]);
    let cause = err.cause;
    while (cause && !seen.has(cause)) {
        seen.add(cause);
        out += '\nCaused by: ';
        if (cause instanceof Error) {
            out += cause.stack || cause.message || String(cause);
            cause = cause.cause;
        } else {
            out += String(cause);
            break;
        }
    }
    return out;
}

function formatArg(arg) {
    if (arg instanceof Error) return formatErrorWithCause(arg);
    if (arg === null || arg === undefined) return String(arg);
    if (typeof arg === 'string') return arg;
    try { return JSON.stringify(arg); } catch { return String(arg); }
}

function normalizeArgs(args) {
    if (args.length === 0) return { message: '', description: undefined };
    if (args.length === 1) {
        const a = args[0];
        if (a instanceof Error) return { message: a.message || String(a), description: formatErrorWithCause(a) };
        return { message: formatArg(a), description: undefined };
    }
    const [first, ...rest] = args;
    return {
        message: formatArg(first),
        description: rest.map(formatArg).join(' '),
    };
}

function makeServerLogger() {
    function log(level, args) {
        try {
            const { message, description } = normalizeArgs(args);
            addLog({
                timestamp: Date.now(),
                level,
                origin: 'server',
                message,
                description,
                source: 'server',
                platform: serverPlatform,
            });
        } catch (e) {
            // never let logging crash the caller
            console.error('[logs] failed to persist log entry:', e);
        }
    }
    // Tag errors so the Express error middleware skips ones already recorded here.
    function markLogged(args) {
        for (const a of args) {
            if (a && typeof a === 'object' && a instanceof Error) {
                try { Object.defineProperty(a, '__logged', { value: true, configurable: true }); } catch {}
            }
        }
    }
    return {
        debug: debuglog('pocketrisu'),
        error: (...args) => { log('error', args); markLogged(args); console.error(...args); },
        warning: (...args) => { log('warning', args); markLogged(args); console.warn(...args); },
        warn: (...args) => { log('warning', args); markLogged(args); console.warn(...args); },
        info: (...args) => { log('info', args); },
    };
}

const logger = makeServerLogger();

// Every filter except paging lives here so countLogs() totals match queryLogs() pages.
function buildFilterWhere({ level, origin, since, excludeLevels, excludeOrigins, excludeBackground, search } = {}) {
    const conditions = [];
    const params = [];
    const needle = textSearchNeedle(search);
    if (needle) {
        conditions.push(textSearchCondition(['message', 'description', 'source', 'platform', 'client_id', 'user_agent']));
        params.push(needle);
    }
    if (level) { conditions.push(`level = ?`); params.push(level); }
    if (origin) { conditions.push(`origin = ?`); params.push(origin); }
    if (typeof since === 'number') { conditions.push(`timestamp >= ?`); params.push(since); }
    if (Array.isArray(excludeLevels) && excludeLevels.length) {
        conditions.push(`level NOT IN (${excludeLevels.map(() => '?').join(',')})`);
        params.push(...excludeLevels);
    }
    if (Array.isArray(excludeOrigins) && excludeOrigins.length) {
        conditions.push(`origin NOT IN (${excludeOrigins.map(() => '?').join(',')})`);
        params.push(...excludeOrigins);
    }
    if (excludeBackground) {
        // NULL source must survive the filter — only named background sources are excluded.
        conditions.push(`(source IS NULL OR source NOT IN (${BACKGROUND_SOURCES.map(() => '?').join(',')}))`);
        params.push(...BACKGROUND_SOURCES);
    }
    return { conditions, params };
}

function queryLogs(opts = {}) {
    const { beforeId, limit } = opts;
    const { conditions, params } = buildFilterWhere(opts);
    // Cursor on id, matching ORDER BY id DESC, so rows sharing a timestamp aren't skipped.
    if (typeof beforeId === 'number') { conditions.push(`id < ?`); params.push(beforeId); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const lim = Math.min(Math.max(Number(limit) || 500, 1), 5000);
    const sql = `SELECT * FROM logs ${where} ORDER BY id DESC LIMIT ?`;
    const rows = db.prepare(sql).all(...params, lim);
    return rows.map(r => ({
        id: r.id,
        timestamp: r.timestamp,
        level: r.level,
        origin: r.origin,
        message: r.message,
        description: r.description,
        source: r.source,
        count: r.count,
        platform: r.platform,
        clientId: r.client_id,
        userAgent: r.user_agent,
    }));
}

function clearLogs() {
    sql.run`DELETE FROM logs`;
    insertedSinceRotate = 0;
}

function countLogs(opts = {}) {
    const { conditions, params } = buildFilterWhere(opts);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT COUNT(*) as n FROM logs ${where}`;
    const row = db.prepare(sql).get(...params);
    return row ? row.n : 0;
}

let handlersInstalled = false;
function installProcessHandlers() {
    if (handlersInstalled) return;
    handlersInstalled = true;

    process.on('uncaughtException', (err) => {
        try {
            addLog({
                timestamp: Date.now(),
                level: 'error',
                origin: 'server',
                source: 'uncaught',
                message: err?.message || String(err),
                description: err?.stack,
                platform: serverPlatform,
            });
        } catch {}
        console.error('[uncaughtException]', err);
        // node:sqlite writes synchronously, so the log entry above is already on disk.
        process.exit(1);
    });

    process.on('unhandledRejection', (reason) => {
        try {
            const err = reason instanceof Error ? reason : null;
            addLog({
                timestamp: Date.now(),
                level: 'error',
                origin: 'server',
                source: 'promise',
                message: err?.message || String(reason),
                description: err?.stack,
                platform: serverPlatform,
            });
        } catch {}
        console.error('[unhandledRejection]', reason);
        process.exit(1);
    });
}

function expressErrorMiddleware(err, req, res, next) {
    if (err && typeof err === 'object' && err.__logged) return next(err);
    try {
        addLog({
            timestamp: Date.now(),
            level: 'error',
            origin: 'server',
            source: 'express',
            message: `${req.method} ${req.path} — ${err?.message || 'error'}`,
            description: err?.stack,
            platform: serverPlatform,
        });
        if (err && typeof err === 'object') {
            try { Object.defineProperty(err, '__logged', { value: true, configurable: true }); } catch {}
        }
    } catch {}
    next(err);
}

export {
    addLog,
    addLogBatch,
    queryLogs,
    clearLogs,
    deleteLog,
    countLogs,
    logger,
    installProcessHandlers,
    expressErrorMiddleware,
    maskSensitive,
};
