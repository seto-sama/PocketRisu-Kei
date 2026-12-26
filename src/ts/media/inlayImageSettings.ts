import type { Database } from '../storage/databaseTypes'
export const INLAY_IMAGE_SIZE_PIXELS = {
  '1k': 1024 * 1024,
  '2k': 2048 * 2048,
  '4k': 4096 * 4096,
  original: Number.POSITIVE_INFINITY,
} as const

export function normalizeInlaySize(size: Database['inlayImageSize']) {
  return Object.hasOwn(INLAY_IMAGE_SIZE_PIXELS, size) ? size : '1k'
}

export function normalizeInlayFormat(format: unknown) {
  return format === 'png' ? format : 'webp'
}

export function normalizeInlayQuality(value: unknown) {
  return Math.min(1, Math.max(0.01, Number(value) || 0.85))
}

export function inlayImageSettings(db: Database) {
  return {
    size: db.inlayImageCompression ? db.inlayImageSize : ('original' as const),
    format: db.inlayImageCompression ? db.inlayImageFormat : ('png' as const),
    lossy: db.inlayImageLossy,
    quality: db.inlayImageQuality,
  }
}
export type InlayCompressionSettings = ReturnType<typeof inlayImageSettings>
