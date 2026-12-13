import express from 'express';

import { addLogBatch, queryLogs, countLogs, clearLogs, deleteLog } from '../logs/logs.js';
import { queryRequestLogs, queryRequestLogById, countRequestLogs, clearRequestLogs, deleteRequestLog, enrichRequestLogs, getRequestLogStorage, setRequestLogMaxBytes } from '../logs/requestLogs.js';
import { listUsage, countUsage, summarizeUsage, clearUsage, deleteUsage, recordReportedUsage, getUsageByJobIds } from '../logs/usageDb.js';

const LOGS_POST_MAX_ENTRIES = 1000;

function installLogsRoutes(app, {
    checkAuth,
    requireSyncClientId,
}) {
    const router = express.Router();
    router.use(async (req, res, next) => {
        if (await checkAuth(req, res)) next();
    });
    const syncClient = (req, res, next) => {
        if (requireSyncClientId(req, res)) next();
    };

    router.get('/system', (req, res) => {
        const parseCsv = (v) => typeof v === 'string' && v.length ? v.split(',').filter(Boolean) : undefined;
        const filterArgs = {
            level: typeof req.query.level === 'string' ? req.query.level : undefined,
            origin: typeof req.query.origin === 'string' ? req.query.origin : undefined,
            since: req.query.since ? Number(req.query.since) : undefined,
            excludeLevels: parseCsv(req.query.exclude_levels),
            excludeOrigins: parseCsv(req.query.exclude_origins),
            excludeBackground: req.query.exclude_background === '1',
            search: req.query.q,
        };
        const rows = queryLogs({
            ...filterArgs,
            beforeId: req.query.before_id ? Number(req.query.before_id) : undefined,
            limit: req.query.limit ? Number(req.query.limit) : undefined,
        });
        res.send({ success: true, content: rows, total: countLogs(filterArgs) });
    });
    router.post('/system', (req, res) => {
        const body = req.body;
        const entries = Array.isArray(body) ? body : [body];
        if (entries.length === 0) {
            return res.send({ success: true, written: 0 });
        }
        if (entries.length > LOGS_POST_MAX_ENTRIES) {
            return res.status(413).send({ error: `too many entries (max ${LOGS_POST_MAX_ENTRIES})` });
        }
        const prepared = entries
            .filter(e => e && typeof e === 'object' && typeof e.message === 'string')
            .map(e => ({
                timestamp: typeof e.timestamp === 'number' ? e.timestamp : Date.now(),
                level: e.level,
                origin: 'client',
                message: e.message,
                description: e.description,
                source: e.source,
                count: e.count,
                platform: e.platform,
                clientId: e.clientId,
                userAgent: e.userAgent,
            }));
        res.send({ success: true, written: addLogBatch(prepared) });
    });
    router.delete('/system', syncClient, (req, res) => {
        clearLogs();
        res.send({ success: true });
    });
    router.delete('/system/:id', syncClient, (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id <= 0) {
            return res.status(400).send({ error: 'invalid log id' });
        }
        res.send({ success: true, deleted: deleteLog(id) });
    });

    router.get('/requests', (req, res) => {
        const filter = { search: req.query.q, chatId: req.query.chat_id };
        res.send({
            success: true,
            content: enrichRequestLogs(queryRequestLogs({
                ...filter,
                limit: req.query.limit,
                beforeId: req.query.before_id,
            }), getUsageByJobIds),
            total: countRequestLogs(filter),
            storage: getRequestLogStorage(),
        });
    });
    router.get('/requests/:id', (req, res) => {
        const log = queryRequestLogById(req.params.id);
        if (!log) return res.status(404).send({ error: 'request log not found' });
        res.send({ success: true, content: log });
    });
    router.put('/requests/limits', syncClient, (req, res, next) => {
        try {
            res.send(setRequestLogMaxBytes(req.body?.maxBytes));
        } catch (error) {
            if (error instanceof RangeError) return res.status(400).send({ success: false });
            next(error);
        }
    });
    router.delete('/requests', syncClient, (req, res) => {
        const scope = req.query.scope;
        if (scope !== 'payload' && scope !== 'all') {
            return res.status(400).send({ success: false });
        }
        clearRequestLogs(scope);
        res.send({ success: true });
    });
    router.delete('/requests/:id', syncClient, (req, res) => {
        res.send({ success: true, deleted: deleteRequestLog(req.params.id) });
    });

    router.get('/usage', (req, res) => {
        const range = { start: req.query.start, end: req.query.end, search: req.query.q };
        res.send({
            success: true,
            content: listUsage({
                limit: req.query.limit,
                beforeId: req.query.before_id,
                ...range,
            }),
            total: countUsage(range),
        });
    });
    router.get('/usage/summary', (req, res) => {
        res.send({
            success: true,
            content: summarizeUsage({
                start: req.query.start,
                end: req.query.end,
            }),
        });
    });
    router.post('/usage/:jobId', syncClient, (req, res) => {
        res.send({
            success: recordReportedUsage({
                ...req.body,
                jobId: req.params.jobId,
            }),
        });
    });
    router.delete('/usage', syncClient, (req, res) => {
        clearUsage();
        res.send({ success: true });
    });
    router.delete('/usage/:jobId', syncClient, (req, res) => {
        res.send({ success: true, deleted: deleteUsage(req.params.jobId) });
    });

    app.use('/api/logs', router);
}

export { installLogsRoutes };
