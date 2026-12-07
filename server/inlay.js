import fs from 'node:fs/promises';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { binaryBodyParser } from './utils/binaryHttp.js';
import { encodeInlayAsset, decodeInlayAsset } from '../src/ts/storage/inlayTransport.ts';
import { isInlayMediaType } from '../shared/inlayTypes.mjs';
import { normalizeInlayExt } from './utils/mime.js';
import { createInlayImageCodec } from './inlayImageCodec.js';
import { createInlayCompressionPool } from './inlayCompressionPool.js';

function createInlayService({
    inlayDir, getVips, getMimeFromExt,
    createCompressionPool = createInlayCompressionPool,
    onCompressionUpdate = () => {},
}) {
    const thumbnailDirs = {
        image: path.join(inlayDir, '.image-thumbnails'),
        video: path.join(inlayDir, '.video-thumbnails'),
    };
    const thumbnailJobs = new Map();
    const inlayOperations = new Map();
    const compressionSources = new Map();
    const { normalizeInlayImageSettings, encodeInlayImageBuffer, encodeThumbnail } = createInlayImageCodec(getVips);
    let compressionStatus = {
        running: false, current: 0, total: 0, compressed: 0, skipped: 0, totalSaved: 0, error: null,
    };

    function getCompressionStatus() {
        return { ...compressionStatus };
    }

    function updateCompressionStatus(update) {
        compressionStatus = { ...compressionStatus, ...update };
        onCompressionUpdate(getCompressionStatus());
    }

    function queueInlayOperation(id, operation) {
        const previous = inlayOperations.get(id) || Promise.resolve();
        const current = previous.then(operation, operation);
        inlayOperations.set(id, current);
        return current.finally(() => {
            if (inlayOperations.get(id) === current) inlayOperations.delete(id);
        });
    }

    async function writeFileAtomically(filePath, data) {
        const stagingDir = path.join(inlayDir, '.staging');
        await fs.mkdir(stagingDir, { recursive: true });
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const temporaryPath = path.join(stagingDir, nodeCrypto.randomUUID());
        try {
            await fs.writeFile(temporaryPath, data);
            await fs.rename(temporaryPath, filePath);
        } finally {
            await fs.unlink(temporaryPath).catch(() => {});
        }
    }

    function isSafeInlayId(id) {
        return typeof id === 'string' && id.length > 0 && !id.includes('\0')
            && !id.includes('/') && !id.includes('\\') && id !== '.' && id !== '..';
    }

    const resolvedInlayDir = path.resolve(inlayDir) + path.sep;

    function assertInsideInlayDir(filePath) {
        if (!path.resolve(filePath).startsWith(resolvedInlayDir)) {
            throw new Error(`Path escapes inlay directory: ${filePath}`);
        }
    }

    function getInlayFilePath(id, ext) {
        if (!isSafeInlayId(id)) throw new Error(`Invalid inlay id: ${id}`);
        const filePath = path.join(inlayDir, `${id}.${normalizeInlayExt(ext)}`);
        assertInsideInlayDir(filePath);
        return filePath;
    }

    function getInlaySidecarPath(id) {
        if (!isSafeInlayId(id)) throw new Error(`Invalid inlay id: ${id}`);
        const filePath = path.join(inlayDir, `${id}.meta.json`);
        assertInsideInlayDir(filePath);
        return filePath;
    }

    function getThumbnailPath(id, type) {
        if (!isSafeInlayId(id)) throw new Error(`Invalid inlay id: ${id}`);
        const thumbnailDir = thumbnailDirs[type];
        if (!thumbnailDir) throw new Error(`Invalid inlay thumbnail type: ${type}`);
        const filePath = path.join(thumbnailDir, `${id}.webp`);
        assertInsideInlayDir(filePath);
        return filePath;
    }

    async function ensureInlayDir() {
        await fs.mkdir(inlayDir, { recursive: true });
    }

    function normalizeInlayInfo(id, info) {
        return {
            ext: normalizeInlayExt(info?.ext),
            name: typeof info?.name === 'string' ? info.name : id,
            type: typeof info?.type === 'string' ? info.type : 'image',
            height: typeof info?.height === 'number' ? info.height : undefined,
            width: typeof info?.width === 'number' ? info.width : undefined,
        };
    }

    async function readInlaySidecar(id) {
        try {
            const raw = await fs.readFile(getInlaySidecarPath(id), 'utf-8');
            return normalizeInlayInfo(id, JSON.parse(raw));
        } catch {
            return null;
        }
    }

    async function resolveInlayFilePath(id, sidecar) {
        if (!isSafeInlayId(id)) return null;
        if (sidecar === undefined) sidecar = await readInlaySidecar(id);
        if (sidecar) {
            const candidate = getInlayFilePath(id, sidecar.ext);
            try { await fs.access(candidate); return candidate; } catch {}
        }
        try {
            const entries = await fs.readdir(inlayDir, { withFileTypes: true });
            const match = entries.find(entry => (
                entry.isFile() && entry.name.startsWith(`${id}.`) && entry.name !== `${id}.meta.json`
            ));
            return match ? path.join(inlayDir, match.name) : null;
        } catch {
            return null;
        }
    }

    async function getInlayFileInfo(id, sidecar) {
        if (sidecar === undefined) sidecar = await readInlaySidecar(id);
        if (sidecar && !isInlayMediaType(sidecar.type)) return null;
        const filePath = await resolveInlayFilePath(id, sidecar);
        if (!filePath) return null;
        const ext = normalizeInlayExt(path.extname(filePath).slice(1));
        const stat = await fs.stat(filePath);
        return { ext, filePath, mtimeMs: stat.mtimeMs, size: stat.size };
    }

    async function readInlayFile(id, sidecar) {
        const info = await getInlayFileInfo(id, sidecar);
        if (!info) return null;
        const buffer = await fs.readFile(info.filePath);
        return { ...info, buffer, mime: getMimeFromExt(info.ext, buffer) };
    }

    async function writeInlaySidecar(id, info) {
        return queueInlayOperation(id, () => replaceInlaySidecar(id, info));
    }

    async function replaceInlaySidecar(id, info) {
        compressionSources.delete(id);
        await writeFileAtomically(getInlaySidecarPath(id), JSON.stringify(normalizeInlayInfo(id, info)));
    }

    async function deleteInlaySidecar(id) {
        return queueInlayOperation(id, async () => {
            compressionSources.delete(id);
            await fs.unlink(getInlaySidecarPath(id)).catch(() => {});
        });
    }

    async function removeThumbnailCaches(id) {
        await Promise.all(Object.keys(thumbnailDirs).map(type => (
            fs.unlink(getThumbnailPath(id, type)).catch(() => {})
        )));
    }

    async function writeInlayFile(id, ext, buffer, info = null, options = {}) {
        return queueInlayOperation(id, () => replaceInlayFile(id, ext, buffer, info, options));
    }

    async function replaceInlayFile(id, ext, buffer, info, options) {
        compressionSources.delete(id);
        const normalizedExt = normalizeInlayExt(ext);
        const filePath = getInlayFilePath(id, normalizedExt);
        const previousPath = await resolveInlayFilePath(id);
        await writeFileAtomically(filePath, Buffer.from(buffer));
        try {
            await replaceInlaySidecar(id, { ...(info || {}), ext: normalizedExt });
        } catch (error) {
            if (filePath !== previousPath) await fs.unlink(filePath).catch(() => {});
            throw error;
        }
        if (previousPath && previousPath !== filePath) await fs.unlink(previousPath).catch(() => {});
        if (!options.preserveThumbnails) await removeThumbnailCaches(id);
    }

    async function deleteInlayFile(id) {
        return queueInlayOperation(id, async () => {
            compressionSources.delete(id);
            const filePath = await resolveInlayFilePath(id);
            if (filePath) await fs.unlink(filePath).catch(() => {});
            await removeThumbnailCaches(id);
            await fs.unlink(getInlaySidecarPath(id)).catch(() => {});
        });
    }

    async function listInlayFiles() {
        await ensureInlayDir();
        const entries = await fs.readdir(inlayDir, { withFileTypes: true });
        const files = entries
            .filter(entry => entry.isFile() && !entry.name.endsWith('.meta.json'))
            .map(entry => {
                const ext = normalizeInlayExt(path.extname(entry.name).slice(1));
                const id = entry.name.slice(0, -(ext.length + 1));
                return { id, ext, filePath: path.join(inlayDir, entry.name) };
            })
            .filter(entry => isSafeInlayId(entry.id));
        const ids = [...new Set(files.map(entry => entry.id))];
        const unsupported = new Set();
        const metadataBatchSize = 32;
        for (let start = 0; start < ids.length; start += metadataBatchSize) {
            const batch = await Promise.all(ids.slice(start, start + metadataBatchSize).map(async id => {
                const info = await readInlaySidecar(id);
                return info && !isInlayMediaType(info.type) ? id : undefined;
            }));
            for (const id of batch) {
                if (id) unsupported.add(id);
            }
        }
        return files.filter(entry => !unsupported.has(entry.id));
    }

    async function readInlayInfoPayload(id) {
        const info = await readInlaySidecar(id);
        return info && isInlayMediaType(info.type) ? Buffer.from(JSON.stringify(info)) : null;
    }

    async function readInlayAssetPayload(id) {
        const sidecar = await readInlaySidecar(id);
        const file = await readInlayFile(id, sidecar);
        if (!file) return null;
        const info = {
            ext: sidecar?.ext || file.ext,
            name: sidecar?.name || id,
            type: sidecar?.type || 'image',
            height: sidecar?.height,
            width: sidecar?.width,
        };
        return Buffer.from(encodeInlayAsset({ ...info, mime: file.mime }, file.buffer).buffer);
    }

    async function sumInlayFsBytes() {
        let total = 0;
        try {
            const inlayFiles = await listInlayFiles();
            await Promise.all(inlayFiles.map(async entry => {
                try {
                    const stat = await fs.stat(entry.filePath);
                    total += stat.size;
                } catch {}
                try {
                    const stat = await fs.stat(getInlaySidecarPath(entry.id));
                    total += stat.size;
                } catch {}
            }));
        } catch {}
        return total;
    }

    const THUMB_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

    async function ensureThumbnail(id, type, frameBuffer = null) {
        const jobKey = `${type}:${id}`;
        const pending = thumbnailJobs.get(jobKey);
        if (pending) return pending;
        const canGenerate = type === 'image' || frameBuffer !== null;

        const job = queueInlayOperation(id, async () => {
            const sidecar = await readInlaySidecar(id);
            if (sidecar?.type !== type) return null;
            if (type === 'image' && !THUMB_IMAGE_EXTS.has(sidecar.ext)) return null;
            const source = await getInlayFileInfo(id, sidecar);
            if (!source) return null;

            const thumbnailPath = getThumbnailPath(id, type);
            try {
                const stat = await fs.stat(thumbnailPath);
                return { filePath: thumbnailPath, stat };
            } catch {}

            if (!canGenerate) return null;

            try {
                const input = frameBuffer || await fs.readFile(source.filePath);
                const thumbnail = await encodeThumbnail(input);
                await writeFileAtomically(thumbnailPath, thumbnail.buffer);
                return { filePath: thumbnailPath, stat: await fs.stat(thumbnailPath) };
            } catch {
                return null;
            }
        });
        if (!canGenerate) return job;

        const trackedJob = job.finally(() => thumbnailJobs.delete(jobKey));
        thumbnailJobs.set(jobKey, trackedJob);
        return trackedJob;
    }

    async function compressInlayImage(id, settings, encode, compressibleExts) {
        const source = await queueInlayOperation(id, async () => {
            const sidecar = await readInlaySidecar(id);
            if (sidecar && sidecar.type !== 'image') return null;
            const original = await readInlayFile(id, sidecar);
            if (!original || !compressibleExts.has(original.ext)) return null;
            const snapshot = { original, sidecar };
            compressionSources.set(id, snapshot);
            return snapshot;
        });
        if (!source) return null;
        try {
            // Encoding runs outside the queue so deletion need not wait for it.
            const encoded = await encode(source.original.buffer, settings);
            return await queueInlayOperation(id, async () => {
                if (compressionSources.get(id) !== source) return null;
                await replaceInlayFile(id, encoded.ext, encoded.buffer, {
                    ...(source.sidecar || {}), width: encoded.width, height: encoded.height,
                }, { preserveThumbnails: true });
                return source.original.buffer.length - encoded.buffer.length;
            });
        } finally {
            if (compressionSources.get(id) === source) compressionSources.delete(id);
        }
    }

    async function compressInlays(settings) {
        if (compressionStatus.running) throw new Error('Inlay compression is already running');
        let pool;
        let error = null;
        try {
            updateCompressionStatus({
                running: true, current: 0, total: 0, compressed: 0, skipped: 0, totalSaved: 0, error: null,
            });
            const compressibleExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif']);
            // Fixed up front so images added during the run are left alone.
            const imageFiles = [...new Set((await listInlayFiles())
                .filter(entry => compressibleExts.has(entry.ext))
                .map(entry => entry.id))];
            updateCompressionStatus({ total: imageFiles.length });
            pool = createCompressionPool(imageFiles.length);
            let next = 0;
            await Promise.all(pool.encoders.map(async encode => {
                while (next < imageFiles.length) {
                    const id = imageFiles[next++];
                    try {
                        const saved = await compressInlayImage(id, settings, encode, compressibleExts);
                        if (saved === null) compressionStatus.skipped++;
                        else {
                            compressionStatus.totalSaved += saved;
                            compressionStatus.compressed++;
                        }
                    } catch {
                        compressionStatus.skipped++;
                    }
                    updateCompressionStatus({ current: compressionStatus.current + 1 });
                }
            }));
            const { total, compressed, skipped, totalSaved } = compressionStatus;
            return { total, compressed, skipped, totalSaved };
        } catch (caught) {
            error = caught?.message || 'Inlay compression failed';
            throw caught;
        } finally {
            await pool?.close();
            updateCompressionStatus({ running: false, error });
        }
    }

    return {
        inlayDir,
        isSafeInlayId,
        normalizeInlayExt,
        ensureInlayDir,
        getInlaySidecarPath,
        getInlayFileInfo,
        readInlayFile,
        decodeInlayAsset,
        readInlayAssetPayload,
        readInlayInfoPayload,
        writeInlaySidecar,
        deleteInlaySidecar,
        writeInlayFile,
        deleteInlayFile,
        listInlayFiles,
        sumInlayFsBytes,
        normalizeInlayImageSettings,
        encodeInlayImageBuffer,
        encodeThumbnail,
        ensureThumbnail,
        compressInlays,
        getCompressionStatus,
    };
}

function installInlaysRoutes(app, { sessionAuthMiddleware, requireSyncClientId, inlayService }) {
    const { normalizeInlayImageSettings, encodeInlayImageBuffer, compressInlays } = inlayService;

    app.get('/api/assets/inlays/compress/status', sessionAuthMiddleware, (_req, res) => {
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

    app.post('/api/assets/inlays/:id/video-thumbnail', sessionAuthMiddleware, binaryBodyParser('2mb'), async (req, res) => {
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

    app.post('/api/assets/inlays/compress', sessionAuthMiddleware, (req, res) => {
        if (!requireSyncClientId(req, res)) return;
        if (inlayService.getCompressionStatus().running) {
            return res.status(409).json({ error: 'Inlay compression is already running' });
        }
        // Progress and failures reach every client through the broadcast status.
        compressInlays(normalizeInlayImageSettings(req.body)).catch(() => {});
        res.status(202).end();
    });
}

export { createInlayService, installInlaysRoutes };
