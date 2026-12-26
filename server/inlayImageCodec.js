import {
  INLAY_IMAGE_SIZE_PIXELS,
  normalizeInlayFormat,
  normalizeInlayQuality,
  normalizeInlaySize,
} from '../src/ts/media/inlayImageSettings.ts'
import { withPngText, withComfyWebp } from './inlayMetadata.js'
import { getInlayThumbnailScale } from '../shared/inlayTypes.mjs'
import { getImageType } from '../src/ts/media/imageType.ts'

const WEBP_EFFORT = 5

export function createInlayImageCodec(getVips) {
  function normalizeInlayImageSettings(input) {
    return {
      size: normalizeInlaySize(input?.size),
      format: normalizeInlayFormat(input?.format),
      lossy: input?.lossy !== false,
      quality: normalizeInlayQuality(input?.quality),
    }
  }

  async function encodeImageBuffer(buffer, { format, options, getScale }) {
    const vips = await getVips()
    const source = vips.Image.newFromBuffer(buffer)
    let rotated = null
    let image = null
    try {
      rotated = source.autorot()
      const scale = getScale(rotated.width, rotated.height)
      image = scale < 1 ? rotated.resize(scale, { kernel: vips.Kernel.lanczos3 }) : rotated
      const encoded = image.writeToBuffer(`.${format}`, { ...options, keep: vips.ForeignKeep.icc })
      return {
        buffer: Buffer.from(encoded),
        ext: format,
        width: image.width,
        height: image.height,
      }
    } finally {
      if (image && image !== rotated) image.delete()
      if (rotated) rotated.delete()
      source.delete()
    }
  }

  async function encodeInlayImageBuffer(buffer, settings) {
    const maxPixels = INLAY_IMAGE_SIZE_PIXELS[settings.size]
    const result = await encodeImageBuffer(buffer, {
      format: settings.format,
      options:
        settings.format === 'png'
          ? { Q: 100 }
          : settings.lossy
            ? { Q: Math.round(settings.quality * 100), effort: WEBP_EFFORT }
            : { lossless: true, effort: WEBP_EFFORT },
      getScale: (width, height) => Math.min(1, Math.sqrt(maxPixels / (width * height))),
    })
    result.buffer =
      result.ext === 'png'
        ? withPngText(buffer, result.buffer)
        : withComfyWebp(buffer, result.buffer, result.width, result.height)
    return result
  }

  function encodeThumbnail(buffer) {
    if (getImageType(buffer) === 'Unknown') throw new Error('Unsupported thumbnail image')
    return encodeImageBuffer(buffer, {
      format: 'webp',
      options: { Q: 75 },
      getScale: getInlayThumbnailScale,
    })
  }
  return { normalizeInlayImageSettings, encodeInlayImageBuffer, encodeThumbnail }
}
