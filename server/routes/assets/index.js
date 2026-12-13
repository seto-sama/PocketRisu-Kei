import { installCardRoutes } from './cards.js';
import express from 'express';
import { pipeline } from 'node:stream/promises';
import { createProgressiveJson } from '../../utils/progressiveJson.js';
import { binaryBodyParser } from '../../utils/binaryHttp.js';
import { decodeAssetKey } from '../../assetStore.js';
import { encodeAssetBatch } from '../../../src/ts/storage/assetTransport.ts';
import { BINARY_MESSAGE_CONTENT_TYPE } from '../../../src/ts/network/binaryMessage.ts';
import { installAssetMediaRoutes } from './media.js';
import { installInlaysRoutes } from './inlays.js';

function installAssetRoutes(app, { assetStore, checkAuth, requireSyncClientId, sessionAuthMiddleware, inlayService }) {
    const authenticated = async (req, res, next) => {
        if (await checkAuth(req, res)) next();
    };
    const writable = [authenticated, (req, res, next) => {
        if (requireSyncClientId(req, res)) next();
    }];
    installCardRoutes(app, { assetStore, authenticated, writable });
    const assetKey = (req, _res, next) => {
        req.assetKey = decodeAssetKey(req.params.hexKey);
        next();
    };

    app.get('/api/assets', authenticated, async (req, res) => {
        const options = {};
        for (const name of ['prefix', 'order', 'limit', 'offset', 'q', 'field', 'caseSensitive', 'withBytes']) {
            if (typeof req.query[name] === 'string') options[name] = req.query[name];
        }
        res.set('Cache-Control', 'no-store').json(await assetStore.list(options));
    });

    app.get('/api/assets/translation-cache', authenticated, async (_req, res) => {
        const total = assetStore.translationCount();
        res.set('Cache-Control', 'private, no-store');
        if (!total) return res.sendStatus(204);
        res.set('x-cache-count', String(total)).type('application/json');
        await pipeline(assetStore.exportTranslations(), res);
    });

    app.get('/api/assets/hypa-metadata', authenticated, async (_req, res) => {
        res.set('Cache-Control', 'private, no-store').type('application/x-ndjson');
        await pipeline(assetStore.hypaMetadata(), res);
    });

    app.put('/api/assets/translation-cache', ...writable,
        express.text({ type: 'application/octet-stream', limit: '512mb' }), async (req, res) => {
            let data;
            try { data = JSON.parse(req.body); } catch { /* Invalid file. */ }
            req.body = undefined;
            const keys = data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data) : null;
            if (!keys || keys.some(key => typeof data[key] !== 'string')) return res.sendStatus(422);
            const progress = createProgressiveJson(req, res);
            try {
                progress.finish(await assetStore.importTranslations(data, keys, progress));
            } catch (error) {
                progress.fail(error);
            }
        });

    app.delete('/api/assets/translation-cache', ...writable, async (_req, res) => {
        await assetStore.clearTranslations();
        res.sendStatus(204);
    });

    app.post('/api/assets/batch', authenticated, async (req, res) => {
        const entries = await assetStore.readMany(req.body);
        res.set('Cache-Control', 'no-store').type(BINARY_MESSAGE_CONTENT_TYPE)
            .send(Buffer.from(encodeAssetBatch(entries)));
    });

    app.delete('/api/assets/batch', ...writable, async (req, res) => {
        await assetStore.mutateCacheBatch({ remove: req.body });
        res.json({ count: req.body.length });
    });

    app.get('/api/assets/:hexKey/data', authenticated, assetKey, async (req, res) => {
        const value = await assetStore.read(req.assetKey);
        res.set('Cache-Control', 'no-store');
        if (value === null) return res.status(204).end();
        res.type('application/octet-stream').send(value);
    });

    app.put('/api/assets/:hexKey/data', ...writable, assetKey, binaryBodyParser('2gb'), async (req, res) => {
        await assetStore.write(req.assetKey, req.body);
        res.json({ success: true });
    });

    app.delete('/api/assets/:hexKey', ...writable, assetKey, async (req, res) => {
        await assetStore.remove(req.assetKey);
        res.json({ success: true });
    });

    installAssetMediaRoutes(app, { sessionAuthMiddleware, inlayService });
    installInlaysRoutes(app, { sessionAuthMiddleware, requireSyncClientId, inlayService });
}

export { installAssetRoutes };
