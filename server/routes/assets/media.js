import { createReadStream } from 'node:fs';
import { kvGet, kvGetUpdatedAt } from '../../db.js';
import { getMimeFromExt } from '../../utils/mime.js';
import { decodeAssetKey } from '../../assetStore.js';

function installAssetMediaRoutes(app, { sessionAuthMiddleware, inlayService }) {
    const { getInlayFileInfo, ensureThumbnail } = inlayService;

    function parseSingleByteRange(rangeHeader, size) {
        if (typeof rangeHeader !== 'string' || !rangeHeader.startsWith('bytes=')) return null
        if (!Number.isSafeInteger(size) || size <= 0) return false

        const spec = rangeHeader.slice('bytes='.length).trim()
        if (!spec || spec.includes(',')) return false

        const separator = spec.indexOf('-')
        if (separator === -1) return false

        const startText = spec.slice(0, separator).trim()
        const endText = spec.slice(separator + 1).trim()
        if (!startText && !endText) return false

        if (!startText) {
            const suffixLength = Number(endText)
            if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return false
            return {
                start: Math.max(size - suffixLength, 0),
                end: size - 1,
            }
        }

        const start = Number(startText)
        const requestedEnd = endText ? Number(endText) : size - 1
        if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(requestedEnd) ||
            start < 0 ||
            start >= size ||
            requestedEnd < start
        ) return false

        return {
            start,
            end: Math.min(requestedEnd, size - 1),
        }
    }

    function pipeFileResponse(res, filePath, options) {
        const stream = createReadStream(filePath, options)
        res.once('close', () => stream.destroy())
        stream.on('error', (error) => {
            if (res.headersSent) res.destroy(error)
            else {
                res.removeHeader('Content-Length')
                res.removeHeader('Content-Range')
                res.removeHeader('Content-Disposition')
                res.status(500).end()
            }
        })
        return stream.pipe(res)
    }

    app.get('/api/assets/:hexKey', sessionAuthMiddleware, async (req, res, next) => {
        try {
            const key = decodeAssetKey(req.params.hexKey)
            const download = req.query.download === '1'
            const filename = typeof req.query.filename === 'string' ? req.query.filename : ''

            if (key.startsWith('inlay/')) {
                const id = key.slice('inlay/'.length)
                const file = await getInlayFileInfo(id)
                if (file) {
                    if (download) res.attachment(filename || `${id}.${file.ext}`)
                    const etag = `"${Math.floor(file.mtimeMs)}"`
                    const cacheHeaders = {
                        'Content-Type': getMimeFromExt(file.ext),
                        'Cache-Control': 'public, max-age=31536000, immutable',
                        'ETag': etag,
                        'Accept-Ranges': 'bytes',
                    }
                    const rangeHeader = req.headers.range
                    if (!rangeHeader && req.headers['if-none-match'] === etag) {
                        return res.status(304).set(cacheHeaders).end()
                    }

                    const shouldUseRange = rangeHeader && (
                        !req.headers['if-range'] || req.headers['if-range'] === etag
                    )
                    const range = shouldUseRange
                        ? parseSingleByteRange(rangeHeader, file.size)
                        : null
                    if (range === false) {
                        return res.status(416).set({
                            ...cacheHeaders,
                            'Content-Range': `bytes */${file.size}`,
                        }).end()
                    }
                    if (range) {
                        res.status(206).set({
                            ...cacheHeaders,
                            'Content-Range': `bytes ${range.start}-${range.end}/${file.size}`,
                            'Content-Length': String(range.end - range.start + 1),
                        })
                        if (req.method === 'HEAD') return res.end()
                        return pipeFileResponse(res, file.filePath, {
                            start: range.start,
                            end: range.end,
                        })
                    }

                    res.set({
                        ...cacheHeaders,
                        'Content-Length': String(file.size),
                    })
                    if (req.method === 'HEAD') return res.end()
                    return pipeFileResponse(res, file.filePath)
                }
                return res.status(404).set('Cache-Control', 'no-store').end()
            }

            const thumbnailAsset = key.startsWith('inlay_thumb/')
                ? { id: key.slice('inlay_thumb/'.length), type: 'image' }
                : key.startsWith('inlay_video_thumb/')
                    ? { id: key.slice('inlay_video_thumb/'.length), type: 'video' }
                    : null
            if (thumbnailAsset) {
                const thumbnail = await ensureThumbnail(thumbnailAsset.id, thumbnailAsset.type)
                if (!thumbnail) return res.status(404).set('Cache-Control', 'no-store').end()
                if (download) res.attachment(filename || `${thumbnailAsset.id}.webp`)

                const isVideo = thumbnailAsset.type === 'video'
                const etagPrefix = isVideo ? 'video-thumb' : 'thumb'
                const cacheHeaders = {
                    'Content-Type': 'image/webp',
                    'Cache-Control': isVideo
                        ? 'public, max-age=86400'
                        : 'public, max-age=31536000, immutable',
                    'ETag': `"${etagPrefix}-${Math.floor(thumbnail.stat.mtimeMs)}"`,
                    'Content-Length': String(thumbnail.stat.size),
                }
                if (req.headers['if-none-match'] === cacheHeaders.ETag) {
                    return res.status(304).set(cacheHeaders).end()
                }
                res.set(cacheHeaders)
                if (req.method === 'HEAD') return res.end()
                return pipeFileResponse(res, thumbnail.filePath)
            }

            const updatedAt = kvGetUpdatedAt(key)
            if (updatedAt === null) return res.status(404).set('Cache-Control', 'no-store').end()

            const etag = `"${updatedAt}"`
            if (req.headers['if-none-match'] === etag) {
                return res.status(304).set('Cache-Control', 'public, max-age=31536000, immutable').end()
            }

            const data = kvGet(key)
            if (!data) return res.status(404).set('Cache-Control', 'no-store').end()

            if (download) res.attachment(filename || key.split('/').pop())
            res.set({
                'Content-Type': getMimeFromExt(key.split('.').pop(), data),
                'Cache-Control': 'public, max-age=31536000, immutable',
                'ETag': etag,
            })
            res.send(data)
        } catch (error) {
            next(error)
        }
    })
}

export { installAssetMediaRoutes };
