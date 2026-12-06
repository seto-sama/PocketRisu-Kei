import { getInlayThumbnailScale } from '../shared/inlayTypes.mjs';
import { getImageType } from '../src/ts/media/imageType.ts';

const IMAGE_SIZE_PIXELS = Object.freeze({
    '1k': 1024 * 1024,
    '2k': 2048 * 2048,
    '4k': 4096 * 4096,
    'original': Number.POSITIVE_INFINITY,
});
const WEBP_EFFORT = 5;

export function createInlayImageCodec(getVips) {
    function normalizeInlayImageSettings(input) {
        const size = Object.hasOwn(IMAGE_SIZE_PIXELS, input?.size) ? input.size : '1k';
        const format = input?.format === 'png' ? 'png' : 'webp';
        const lossy = input?.lossy !== false;
        const rawQuality = Number(input?.quality);
        const quality = Number.isFinite(rawQuality)
            ? Math.min(1, Math.max(0.01, rawQuality > 1 ? rawQuality / 100 : rawQuality))
            : 0.85;
        return { size, format, lossy, quality };
    }

    async function encodeImageBuffer(buffer, { format, options, getScale }) {
        const vips = await getVips();
        const source = vips.Image.newFromBuffer(buffer);
        let rotated = null;
        let image = null;
        try {
            rotated = source.autorot();
            const scale = getScale(rotated.width, rotated.height);
            image = scale < 1 ? rotated.resize(scale, { kernel: vips.Kernel.lanczos3 }) : rotated;
            return {
                buffer: Buffer.from(image.writeToBuffer(`.${format}`, options)),
                ext: format,
                width: image.width,
                height: image.height,
            };
        } finally {
            if (image && image !== rotated) image.delete();
            if (rotated) rotated.delete();
            source.delete();
        }
    }

    function encodeInlayImageBuffer(buffer, settings) {
        const maxPixels = IMAGE_SIZE_PIXELS[settings.size];
        return encodeImageBuffer(buffer, {
            format: settings.format,
            options: settings.format === 'png' ? { Q: 100 }
                : settings.lossy
                    ? { Q: Math.round(settings.quality * 100), effort: WEBP_EFFORT }
                    : { lossless: true, effort: WEBP_EFFORT },
            getScale: (width, height) => Math.min(1, Math.sqrt(maxPixels / (width * height))),
        });
    }

    function encodeThumbnail(buffer) {
        if (getImageType(buffer) === 'Unknown') throw new Error('Unsupported thumbnail image');
        return encodeImageBuffer(buffer, {
            format: 'webp', options: { Q: 75 }, getScale: getInlayThumbnailScale,
        });
    }

    return { normalizeInlayImageSettings, encodeInlayImageBuffer, encodeThumbnail };
}
