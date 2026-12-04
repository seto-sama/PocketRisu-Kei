import { textSearchCondition, textSearchNeedle, withTransaction } from '../sqlite.js';
import { maskSensitive } from './logs.js';
import { requestDb as db, scriptStore } from './logDatabases.js';
import { extractRequestModel } from './requestMetadata.js';
import { setRequestLogMaxBytes as saveRequestLogMaxBytes } from './requestLogLimits.js';

const REQUEST_LOG_LIST_LIMIT = 100;

const sql = db.createTagStore();

function sanitize(value) {
    return maskSensitive(String(value ?? ''));
}

function normalizeLog(log) {
    const payload = { body: sanitize(log.body), header: sanitize(log.header), response: sanitize(log.response) };
    return {
        ...payload,
        id: String(log.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`).slice(0, 128),
        timestamp: typeof log.timestamp === 'number' ? log.timestamp : Date.now(),
        date: String(log.date ?? '').slice(0, 64),
        url: sanitize(log.url).slice(0, 4096),
        model: extractRequestModel(log.body, log.url),
        success: log.success ? 1 : 0,
        responseType: log.responseType ? String(log.responseType).slice(0, 64) : null,
        chatId: log.chatId ? String(log.chatId).slice(0, 128) : null,
        status: Number.isInteger(log.status) ? log.status : null,
        clientId: log.clientId ? String(log.clientId).slice(0, 64) : null,
        platform: log.platform ? String(log.platform).slice(0, 128) : null,
        durationMs: Number.isFinite(log.durationMs) ? Math.max(0, Math.round(log.durationMs)) : null,
    };
}

function writeImmediately(fn) {
    return withTransaction(db, fn, 'IMMEDIATE');
}

function addRequestLog(log) {
    const entry = normalizeLog(log);
    writeImmediately(() => {
        sql.run`
            INSERT INTO requests (
                id, timestamp, date, url, success, response_type, chat_id,
                status, client_id, platform, duration_ms, model
            ) VALUES (
                ${entry.id}, ${entry.timestamp}, ${entry.date}, ${entry.url}, ${entry.success},
                ${entry.responseType}, ${entry.chatId}, ${entry.status}, ${entry.clientId},
                ${entry.platform}, ${entry.durationMs}, ${entry.model}
            )
            ON CONFLICT(id) DO UPDATE SET
                timestamp = excluded.timestamp, date = excluded.date, url = excluded.url,
                success = excluded.success, response_type = excluded.response_type,
                chat_id = excluded.chat_id, status = excluded.status, client_id = excluded.client_id,
                platform = excluded.platform, duration_ms = excluded.duration_ms, model = excluded.model
        `;
        scriptStore.upsert(entry);
    });
}

function getRequestLogStorage() {
    return scriptStore.getStorage();
}

function setRequestLogMaxBytes(maxBytes) {
    saveRequestLogMaxBytes(maxBytes);
    writeImmediately(() => scriptStore.trim());
    return getRequestLogStorage();
}

function clearRequestLogs(scope) {
    writeImmediately(() => {
        scriptStore.clear();
        if (scope === 'all') sql.run`DELETE FROM requests`;
    });
}

function deleteRequestLog(id) {
    const key = String(id).slice(0, 128);
    return writeImmediately(() => {
        scriptStore.delete(key);
        return sql.run`DELETE FROM requests WHERE id = ${key}`.changes === 1;
    });
}

function updateRequestLogResponseById(id, response, status, success = true, completedAt = Date.now()) {
    if (!id) return false;
    const entry = {
        id: String(id).slice(0, 128), response: sanitize(response),
        success: success ? 1 : 0, status: Number.isInteger(status) ? status : null,
        completedAt: Number.isFinite(completedAt) ? Math.round(completedAt) : Date.now(),
    };
    return writeImmediately(() => {
        const { changes } = sql.run`
            UPDATE requests
            SET success = ${entry.success}, status = COALESCE(${entry.status}, status), response_type = 'stream',
                duration_ms = MAX(0, ${entry.completedAt} - timestamp)
            WHERE id = ${entry.id}
        `;
        if (changes !== 1) return false;
        scriptStore.updateResponse(entry);
        return true;
    });
}

function mapRequestLog(row) {
    if (!row) return null;
    const {
        response_type: responseType, chat_id: chatId, client_id: clientId,
        duration_ms: responseDurationMs, payloadAvailable, ...log
    } = row;
    return {
        ...log, responseType, chatId, clientId, responseDurationMs,
        success: log.success === 1,
        ...(payloadAvailable !== undefined ? { payloadAvailable: payloadAvailable === 1 } : {}),
    };
}

// Provider and the reported model live on the usage row the list is enriched with.
const REQUEST_SEARCH = `(${textSearchCondition(['url', 'status', 'client_id', 'platform', 'chat_id', 'response_type', 'model', 'date'])}
    OR EXISTS (SELECT 1 FROM usage WHERE usage.komet_id = requests.id
        AND ${textSearchCondition(['usage.provider', 'usage.model'])}))`;
const REQUEST_CURSOR = '(timestamp, rowid) < (SELECT timestamp, rowid FROM requests WHERE id = ?)';
const REQUEST_ORDER = 'ORDER BY timestamp DESC, rowid DESC LIMIT ?';
const searchRequests = db.prepare(`SELECT * FROM requests WHERE ${REQUEST_SEARCH} ${REQUEST_ORDER}`);
const searchRequestsBefore = db.prepare(`SELECT * FROM requests WHERE ${REQUEST_SEARCH} AND ${REQUEST_CURSOR} ${REQUEST_ORDER}`);
const countSearchedRequests = db.prepare(`SELECT COUNT(*) AS total FROM requests WHERE ${REQUEST_SEARCH}`);

function queryRequestLogs(options = {}) {
    if (typeof options === 'number') options = { limit: options };
    const safeLimit = Math.min(Math.max(Number(options.limit) || REQUEST_LOG_LIST_LIMIT, 1), REQUEST_LOG_LIST_LIMIT);
    const beforeId = options.beforeId ? String(options.beforeId).slice(0, 128) : null;
    const needle = textSearchNeedle(options.search);
    let rows;
    if (needle) {
        rows = beforeId
            ? searchRequestsBefore.all(needle, needle, beforeId, safeLimit)
            : searchRequests.all(needle, needle, safeLimit);
    } else {
        rows = beforeId
            ? sql.all`
                SELECT * FROM requests
                WHERE (timestamp, rowid) < (SELECT timestamp, rowid FROM requests WHERE id = ${beforeId})
                ORDER BY timestamp DESC, rowid DESC LIMIT ${safeLimit}
            `
            : sql.all`SELECT * FROM requests ORDER BY timestamp DESC, rowid DESC LIMIT ${safeLimit}`;
    }
    return rows.map(mapRequestLog);
}

function countRequestLogs(search) {
    const needle = textSearchNeedle(search);
    return needle
        ? countSearchedRequests.get(needle, needle).total
        : sql.get`SELECT COUNT(*) AS total FROM requests`.total;
}

function queryRequestLogById(id) {
    if (!id) return null;
    return mapRequestLog(sql.get`
        SELECT log.*, COALESCE(payload.body, '') AS body, COALESCE(payload.header, '') AS header,
            COALESCE(payload.response, '') AS response, payload.id IS NOT NULL AS payloadAvailable
        FROM requests AS log LEFT JOIN request_script.request_payloads AS payload ON payload.id = log.id
        WHERE log.id = ${String(id).slice(0, 128)}
    `);
}

function queryRequestLogMetadataById(id) {
    if (!id) return null;
    return mapRequestLog(sql.get`SELECT * FROM requests WHERE id = ${String(id).slice(0, 128)}`);
}

function queryRequestLogByChatId(chatId) {
    if (!chatId) return null;
    return mapRequestLog(sql.get`
        SELECT log.*, COALESCE(payload.body, '') AS body, COALESCE(payload.header, '') AS header,
            COALESCE(payload.response, '') AS response, payload.id IS NOT NULL AS payloadAvailable
        FROM requests AS log LEFT JOIN request_script.request_payloads AS payload ON payload.id = log.id
        WHERE log.chat_id = ${String(chatId).slice(0, 128)}
        ORDER BY log.timestamp DESC, log.rowid DESC LIMIT 1
    `);
}

function enrichRequestLogs(logs, getUsageByJobIds) {
    if (!getUsageByJobIds || logs.length === 0) return logs;
    const usageRows = getUsageByJobIds(logs.map(log => log.id));
    const usageByJobId = new Map(usageRows.map(usage => [usage.jobId, usage]));
    return logs.map(log => {
        const usage = usageByJobId.get(log.id);
        return {
            ...log,
            provider: usage?.provider ?? undefined,
            model: usage?.model ?? log.model ?? undefined,
            promptTokens: usage?.promptTokens ?? undefined,
            completionTokens: usage?.completionTokens ?? undefined,
        };
    });
}

export {
    getRequestLogStorage,
    setRequestLogMaxBytes,
    enrichRequestLogs,
    addRequestLog,
    queryRequestLogs,
    queryRequestLogById,
    queryRequestLogMetadataById,
    queryRequestLogByChatId,
    countRequestLogs,
    clearRequestLogs,
    deleteRequestLog,
    updateRequestLogResponseById,
};
