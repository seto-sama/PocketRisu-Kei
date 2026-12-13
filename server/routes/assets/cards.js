import { Writable } from 'node:stream';
import { ZipWriter, Uint8ArrayReader } from '../../utils/zip.js';
import { binaryBodyParser, decodeBinaryRequest } from '../../utils/binaryHttp.js';
import { decodeAssetBatch } from '../../../src/ts/storage/assetTransport.ts';
import { charXMetadata, isStoredCardAsset } from '../../../src/ts/storage/charx.ts';

const validPath = (path, prefix) => typeof path === 'string' && path.startsWith(prefix)
    && !/[\\\0]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');

export function installCardRoutes(app, { assetStore, authenticated, writable }) {
    app.post('/api/assets/card-info', authenticated, (req, res) => {
        res.set('Cache-Control', 'no-store').json(assetStore.cardInfo(req.body, req.query.images === '1'));
    });

    app.put('/api/assets/card-batch', ...writable, binaryBodyParser('51mb'), async (req, res) => {
        const entries = decodeBinaryRequest(req, res, decodeAssetBatch);
        if (!entries) return;
        await assetStore.saveCardAssets(entries);
        res.json({ count: entries.length });
    });

    app.post('/api/assets/charx', authenticated, binaryBodyParser('200mb'), async (req, res) => {
        const request = decodeBinaryRequest(req, res);
        if (!request) return;
        const { metadata: { entries, card, avatarLength }, bytes } = request;
        if (!Array.isArray(entries) || !card || !Number.isSafeInteger(avatarLength)
            || avatarLength < 0 || avatarLength > bytes.length
            || entries.some(item => !item || !(item.key === null ? avatarLength : isStoredCardAsset(item.key))
                || !validPath(item.path, 'assets/') || !validPath(item.metaPath, 'x_meta/'))) {
            return res.sendStatus(400);
        }
        const { sizes } = assetStore.cardInfo(entries.filter(item => item.key !== null).map(item => item.key));
        if (sizes.includes(null)) return res.sendStatus(404);
        res.set('Cache-Control', 'private, no-store').type('application/zip');
        res.set('x-asset-bytes', String(sizes.reduce((sum, size) => sum + size, avatarLength)));
        const zip = new ZipWriter(Writable.toWeb(res));
        const add = (path, value, level = 0) => zip.add(path, new Uint8ArrayReader(value), { level });
        try {
            for (const { key, path, metaPath } of entries) {
                if (res.destroyed) return;
                const data = key === null ? bytes.subarray(0, avatarLength) : await assetStore.read(key);
                if (!data) throw new Error('Missing CharX asset');
                await add(metaPath, Buffer.from(charXMetadata(data)), 6);
                await add(path, data);
            }
            await add('module.risum', bytes.subarray(avatarLength));
            await add('card.json', Buffer.from(JSON.stringify(card, null, 4)));
            await zip.close();
        } catch (error) {
            if (!res.headersSent) throw error;
            res.destroy(error);
        }
    });
}
