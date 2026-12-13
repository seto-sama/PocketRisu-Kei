import { binaryBodyParser, decodeBinaryRequest } from '../../utils/binaryHttp.js';
import { decodeAssetKey } from '../../assetStore.js';
import { encodeAssetBatch, decodeAssetBatch } from '../../../src/ts/storage/assetTransport.ts';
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

    app.post('/api/assets/batch', authenticated, async (req, res) => {
        const entries = await assetStore.readMany(req.body);
        res.set('Cache-Control', 'no-store').type(BINARY_MESSAGE_CONTENT_TYPE)
            .send(Buffer.from(encodeAssetBatch(entries)));
    });

    app.put('/api/assets/batch', ...writable, binaryBodyParser('2gb'), async (req, res) => {
        const entries = decodeBinaryRequest(req, res, decodeAssetBatch);
        if (!entries) return;
        await assetStore.mutateCacheBatch({ entries });
        res.json({ count: entries.length });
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
