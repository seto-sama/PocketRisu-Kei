import path from 'node:path';
import fs from 'node:fs/promises';
import { withTransaction } from '../sqlite.js';
import { decodeRisuSave } from '../utils/risuSave.js';
import { encodeSnapshot } from '../snapshotFormat.js';
import { importPromptPresetSelection } from '../../shared/promptPresetSelection.mjs';
import { readBackupNotes, getBackupNote } from '../backupNotes.js';
import { createMigrationProgress } from './migrationProgress.js';

const MANUAL_IMPORTED_PREFIX = 'manual-snapshot-imported/';
const SNAPSHOT_MIGRATION_KEY = 'migration/snapshots-2.4.1';

async function convertLegacySnapshot(raw) {
    const database = importPromptPresetSelection(await decodeRisuSave(raw));
    return Buffer.from(encodeSnapshot(database));
}

export async function migrateLegacySnapshots({
    sqliteDb, kvGet, kvSet, kvSetChunked, kvSize, kvList, backupLocation, logger,
    filenamePattern, manualSnapshotKey, writeManualNote,
}) {
    // 2.4.0 has automatic KV snapshots and manual files; capture only the old automatic keys once.
    const checkpoint = kvGet(SNAPSHOT_MIGRATION_KEY);
    let pending = checkpoint ? JSON.parse(Buffer.from(checkpoint).toString('utf-8')) : kvList('database/dbbackup-');
    if (!checkpoint) kvSet(SNAPSHOT_MIGRATION_KEY, Buffer.from(JSON.stringify(pending)));
    const dir = path.join(backupLocation.backupState.backupsDir, 'snapshot');
    const names = await fs.readdir(dir).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    // Keep files; per-file markers prevent deleted snapshots from being imported again.
    const files = names.filter(filename => filenamePattern.test(filename)
        && !kvGet(MANUAL_IMPORTED_PREFIX + filename));
    const progress = createMigrationProgress('Snapshots (2.4.0 -> 2.4.1)', pending.length + files.length);
    for (const key of pending) {
        try {
            const raw = kvGet(key);
            const converted = raw ? await convertLegacySnapshot(raw) : null;
            const remaining = pending.filter(item => item !== key);
            withTransaction(sqliteDb, () => {
                // Do not resurrect a snapshot deleted while its legacy body was decoding.
                const current = kvGet(key);
                if (converted && current && Buffer.from(current).equals(raw)) kvSetChunked(key, converted);
                kvSet(SNAPSHOT_MIGRATION_KEY, Buffer.from(JSON.stringify(remaining)));
            });
            pending = remaining;
            progress.advance();
        } catch (error) {
            logger.warn(`[Snapshot] Could not migrate ${key}:`, error?.message || error);
            progress.advance({ failed: true });
        }
    }
    const notes = files.length ? readBackupNotes(backupLocation.backupState.backupsDir) : {};
    for (const filename of files) {
        try {
            const converted = await convertLegacySnapshot(await fs.readFile(path.join(dir, filename)));
            withTransaction(sqliteDb, () => {
                // Recheck after I/O in case another request imported and then deleted this snapshot.
                if (kvGet(MANUAL_IMPORTED_PREFIX + filename)) return;
                if (kvSize(manualSnapshotKey(filename)) == null) {
                    kvSetChunked(manualSnapshotKey(filename), converted);
                    writeManualNote(filename, getBackupNote(notes, 'manual', filename));
                }
                kvSet(MANUAL_IMPORTED_PREFIX + filename, Buffer.from('1'));
            });
            progress.advance();
        } catch (error) {
            logger.warn(`[Manual snapshot] Could not import ${filename}:`, error?.message || error);
            progress.advance({ failed: true });
        }
    }
    progress.finish();
}
