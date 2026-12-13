import { parentPort } from 'node:worker_threads';
import Vips from 'wasm-vips';
import { createInlayImageCodec } from './inlayImageCodec.js';

let vipsPromise;
const { encodeInlayImageBuffer } = createInlayImageCodec(() => {
    vipsPromise ??= Vips().then(vips => {
        vips.concurrency(1);
        return vips;
    });
    return vipsPromise;
});

parentPort.on('message', async ({ buffer, settings }) => {
    try {
        const encoded = await encodeInlayImageBuffer(buffer, settings);
        // Own the backing buffer so transferring it does not copy or detach pooled memory.
        const bytes = Uint8Array.from(encoded.buffer);
        parentPort.postMessage({ ...encoded, buffer: bytes }, [bytes.buffer]);
    } catch (error) {
        parentPort.postMessage({ error: error?.message || 'Image encoding failed' });
    }
});
