import { setImmediate } from 'node:timers/promises';
import { normalizeApiError } from './apiErrors.js';

function createProgressiveJson(req, res) {
    const streaming = String(req.headers.accept ?? '').includes('application/x-ndjson');
    const closed = () => res.destroyed || res.writableEnded;
    if (streaming) {
        res.setHeader('content-type', 'application/x-ndjson');
        res.setHeader('cache-control', 'no-store, no-transform');
        res.setHeader('x-accel-buffering', 'no');
        res.flushHeaders();
    }

    return {
        get closed() { return closed(); },
        async update(data) {
            if (closed()) return false;
            if (!streaming) return true;
            if (!res.write(JSON.stringify({ type: 'update', data }) + '\n')) {
                await new Promise(resolve => {
                    const finish = () => {
                        res.off('drain', finish);
                        res.off('close', finish);
                        resolve();
                    };
                    res.once('drain', finish);
                    res.once('close', finish);
                });
            }
            // Let the socket flush before the next synchronous SQLite calculation.
            await setImmediate();
            return !closed();
        },
        finish(data) {
            if (closed()) return;
            if (streaming) res.end(JSON.stringify({ type: 'done' }) + '\n');
            else res.json(data);
        },
        fail(caught) {
            if (closed()) return;
            if (!streaming) throw caught;
            const error = normalizeApiError(caught);
            res.end(JSON.stringify({
                type: 'error',
                message: error?.message || 'Failed to load data',
                ...(error?.code ? { code: error.code } : {}),
            }) + '\n');
        },
    };
}

export { createProgressiveJson };
