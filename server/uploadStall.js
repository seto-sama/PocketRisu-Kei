// Buffered or newly read socket bytes count as client activity, so server-side
// backpressure or a long synchronous step is not mistaken for a vanished client.
function watchUploadStall(req, stallMs) {
    let lastActivityAt = Date.now();
    let bytesReadSeen = socketBytesRead();
    let stopped = false;

    function socketBytesRead() {
        return req.socket ? req.socket.bytesRead : 0;
    }
    function clientSent() {
        const bytesRead = socketBytesRead();
        const moved = bytesRead !== bytesReadSeen;
        bytesReadSeen = bytesRead;
        return moved || req.readableLength > 0;
    }
    function stalled() {
        if (clientSent()) lastActivityAt = Date.now();
        return Date.now() - lastActivityAt >= stallMs;
    }

    const timer = setInterval(() => {
        if (req.complete) {
            clearInterval(timer);
            return;
        }
        if (!stalled()) return;
        setImmediate(() => {
            if (stopped || req.complete || req.destroyed || !stalled()) return;
            clearInterval(timer);
            req.destroy(new Error('Backup upload stalled'));
        });
    }, Math.min(stallMs, 10 * 1000));
    timer.unref();

    return {
        stop: () => {
            stopped = true;
            clearInterval(timer);
        },
    };
}

export { watchUploadStall };
