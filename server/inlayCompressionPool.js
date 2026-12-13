import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

export function createInlayCompressionPool(imageCount) {
    const workers = [];
    const encoders = Array.from({ length: Math.min(2, availableParallelism(), imageCount) }, () => {
        const worker = new Worker(new URL('./inlayCompressionWorker.js', import.meta.url));
        workers.push(worker);
        let pending = null;
        let failure = null;
        function fail(error) {
            failure = error;
            pending?.reject(error);
            pending = null;
        }
        worker.on('error', fail);
        worker.on('exit', code => fail(new Error(`Image worker exited (${code})`)));
        worker.on('message', message => {
            const request = pending;
            pending = null;
            if (message.error) request.reject(new Error(message.error));
            else request.resolve({ ...message, buffer: Buffer.from(message.buffer) });
        });
        return (buffer, settings) => new Promise((resolve, reject) => {
            if (failure) return reject(failure);
            pending = { resolve, reject };
            try {
                worker.postMessage({ buffer, settings });
            } catch (error) {
                fail(error);
            }
        });
    });
    return {
        encoders,
        close: () => Promise.allSettled(workers.map(worker => worker.terminate())),
    };
}
