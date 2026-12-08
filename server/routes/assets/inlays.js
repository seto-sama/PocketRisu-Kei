import { binaryBodyParser } from '../../utils/binaryHttp.js';

function installInlaysRoutes(app, { sessionAuthMiddleware, requireSyncClientId, inlayService }) {
    const { normalizeInlayImageSettings, encodeInlayImageBuffer, compressInlays } = inlayService;

    app.get('/api/assets/inlays/compression', sessionAuthMiddleware, (_req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json(inlayService.getCompressionStatus());
    });

    app.post('/api/assets/inlays/encode-webp', sessionAuthMiddleware, binaryBodyParser('2gb'), async (req, res) => {
        if (!requireSyncClientId(req, res)) return;
        try {
            if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
                return res.status(400).json({ error: 'Image body required' });
            }
            const settings = normalizeInlayImageSettings({
                size: 'original',
                format: 'webp',
                lossy: req.headers['x-inlay-lossy'] !== '0',
                quality: req.headers['x-inlay-quality'],
            });
            const encoded = await encodeInlayImageBuffer(req.body, settings);
            res.setHeader('Content-Type', 'image/webp');
            res.setHeader('Content-Length', encoded.buffer.length);
            return res.send(encoded.buffer);
        } catch (error) {
            return res.status(400).json({ error: error?.message || 'Image encoding failed' });
        }
    });

    app.put('/api/assets/inlays/:id/video-thumbnail', sessionAuthMiddleware, binaryBodyParser('2mb'), async (req, res) => {
        if (!requireSyncClientId(req, res)) return;
        if (!inlayService.isSafeInlayId(req.params.id) || !Buffer.isBuffer(req.body) || req.body.length === 0) {
            return res.status(400).json({ error: 'Video id and thumbnail body required' });
        }
        try {
            const thumbnail = await inlayService.ensureThumbnail(req.params.id, 'video', req.body);
            if (!thumbnail) return res.status(400).json({ error: 'Video thumbnail could not be saved' });
            return res.status(204).end();
        } catch (error) {
            return res.status(400).json({ error: error?.message || 'Video thumbnail could not be saved' });
        }
    });

    app.post('/api/assets/inlays/compression', sessionAuthMiddleware, (req, res) => {
        if (!requireSyncClientId(req, res)) return;
        if (inlayService.getCompressionStatus().running) {
            return res.status(409).json({ error: 'Inlay compression is already running' });
        }
        // Progress and failures reach every client through the broadcast status.
        compressInlays(normalizeInlayImageSettings(req.body)).catch(() => {});
        res.status(202).end();
    });
}

export { installInlaysRoutes };
