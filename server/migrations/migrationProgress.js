export function createMigrationProgress(label, total) {
    const startedAt = Date.now();
    let lastReportAt = startedAt;
    let processed = 0;
    let failed = 0;
    let frame = 0;
    const interactive = process.stderr.isTTY && process.env.TERM !== 'dumb';

    function gauge(percent) {
        const columns = process.stderr.columns || 80;
        const count = `${String(processed).padStart(String(total).length)}/${total}`;
        const suffix = ` ${`${percent}%`.padStart(4)} ${count}`;
        const prefix = columns >= 40 ? '[Migration] ' : '';
        const width = Math.min(24, Math.max(4, columns - prefix.length - suffix.length - 16));
        const title = label.slice(0, Math.max(0, columns - prefix.length - suffix.length - width - 4));
        const eaten = Math.floor(processed * width / total);
        let bar = '='.repeat(eaten);
        if (eaten < width) {
            const mouth = frame++ % 2 ? 'c' : 'C';
            bar += process.env.NO_COLOR === undefined ? `\x1b[1;33m${mouth}\x1b[0m` : mouth;
            bar += '.'.repeat(width - eaten - 1);
        }
        return `${prefix}${title} [${bar}]${suffix}`;
    }

    function report(status = '') {
        if (!total) return;
        const percent = Math.floor(processed * 100 / total);
        // Imported database helpers also serve scripts that emit structured results on stdout.
        if (interactive) {
            process.stderr.write(`\r\x1b[2K${gauge(percent)}${status}${status ? '\n' : ''}`);
        } else {
            process.stderr.write(`[Migration] ${label}: ${processed}/${total} processed (${percent}%)${status}\n`);
        }
    }

    report();
    return {
        advance({ count = 1, failed: itemFailed = false } = {}) {
            processed += count;
            if (itemFailed) failed += count;
            const now = Date.now();
            if (processed < total && now - lastReportAt >= (interactive ? 80 : 1000)) {
                report();
                lastReportAt = now;
            }
        },
        finish() {
            const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
            const status = failed ? `${failed} failed; will retry at next startup` : 'complete';
            report(` - ${status} (${elapsed}s)`);
        },
    };
}
