import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { normalizeInlayInfo, normalizeInlayMeta } from '../../src/ts/storage/inlayInfo.ts';
import { runOnce } from './appDataMigration.js';
import { createMigrationProgress } from './migrationProgress.js';
import { getMimeFromExt } from '../utils/mime.js';
import { isInlayMediaType } from '../../shared/inlayTypes.mjs';

export function migrateInlayInfo({ sqliteDb, kvList, kvGet, kvDel, inlayService }) {
    runOnce(sqliteDb, 'inlay-info-files', () => {
        const keys = kvList('inlay_meta/');
        const progress = createMigrationProgress('Inlay metadata files', keys.length);
        for (const key of keys) {
            const id = key.slice('inlay_meta/'.length);
            if (!inlayService.isSafeInlayId(id)) throw new Error('Invalid legacy inlay metadata key');
            const meta = normalizeInlayMeta(JSON.parse(Buffer.from(kvGet(key)).toString('utf8')));
            if (!meta) throw new Error('Invalid legacy inlay metadata');
            const destination = inlayService.getInlaySidecarPath(id);
            let current;
            try { current = JSON.parse(fs.readFileSync(destination, 'utf8')); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            if (!current) {
                const directory = path.dirname(destination);
                const files = fs.existsSync(directory) ? fs.readdirSync(directory, { withFileTypes: true }) : [];
                const media = files.find(entry => entry.isFile() && entry.name.startsWith(`${id}.`)
                    && !entry.name.endsWith('.meta.json'));
                const ext = media ? path.extname(media.name).slice(1) : 'bin';
                const type = getMimeFromExt(ext).split('/')[0];
                current = { ext, type: isInlayMediaType(type) ? type : 'image' };
            }
            const info = normalizeInlayInfo(id, { ...current, meta: normalizeInlayMeta(current.meta) ?? meta });
            const staging = path.join(path.dirname(destination), '.staging');
            fs.mkdirSync(staging, { recursive: true });
            const temporary = path.join(staging, randomUUID());
            try {
                fs.writeFileSync(temporary, JSON.stringify(info));
                fs.renameSync(temporary, destination);
                kvDel(key);
            } finally {
                fs.rmSync(temporary, { force: true });
            }
            progress.advance();
        }
        progress.finish();
    });
}
