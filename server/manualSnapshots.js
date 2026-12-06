import path from 'node:path';
import fs from 'node:fs/promises';
import { withTransaction } from './sqlite.js';
import { decodeRisuSave, encodeRisuSaveLegacy } from './utils/risuSave.js';
import { exportPromptPresetSelection } from '../shared/promptPresetSelection.mjs';
import { normalizeBackupNote, readBackupNotes, getBackupNote } from './backupNotes.js';

const MANUAL_SNAPSHOT_FILENAME_REGEX = /^dbbackup-\d+\.bin$/;
const MANUAL_SNAPSHOT_PREFIX = 'database/manual-';
const MANUAL_NOTE_PREFIX = 'manual-snapshot-note/';
const MANUAL_IMPORTED_PREFIX = 'manual-snapshot-imported/';

function createManualSnapshotStore({
    sqliteDb,
    kvGet,
    kvSet,
    kvSetChunked,
    kvDel,
    kvSize,
    backupLocation,
    logger,
}) {
    const manualSnapshotKey = id => MANUAL_SNAPSHOT_PREFIX + id;

    function readManualNote(id) {
        const raw = kvGet(MANUAL_NOTE_PREFIX + id);
        return raw ? Buffer.from(raw).toString('utf-8') : '';
    }

    function writeManualNote(id, value) {
        const note = normalizeBackupNote(value);
        if (note) kvSet(MANUAL_NOTE_PREFIX + id, Buffer.from(note));
        else kvDel(MANUAL_NOTE_PREFIX + id);
        return note;
    }

    function saveManualSnapshot(database, note, timestamp = Date.now()) {
        const blob = encodeRisuSaveLegacy(exportPromptPresetSelection(database));
        let tick = Math.round(timestamp / 100);
        while (kvSize(manualSnapshotKey(`dbbackup-${tick}.bin`)) != null) tick += 1;
        const filename = `dbbackup-${tick}.bin`;
        return withTransaction(sqliteDb, () => {
            kvSetChunked(manualSnapshotKey(filename), Buffer.from(blob));
            return { filename, size: blob.length, timestamp: tick * 100, note: writeManualNote(filename, note) };
        });
    }

    // Keep legacy files; per-file markers allow retries without resurrecting deleted snapshots.
    async function importManualSnapshotFiles() {
        const dir = path.join(backupLocation.backupState.backupsDir, 'snapshot');
        const names = await fs.readdir(dir).catch(error => {
            if (error.code === 'ENOENT') return [];
            throw error;
        });
        const notes = readBackupNotes(backupLocation.backupState.backupsDir);
        for (const filename of names) {
            if (!MANUAL_SNAPSHOT_FILENAME_REGEX.test(filename) || kvGet(MANUAL_IMPORTED_PREFIX + filename)) continue;
            try {
                const database = await decodeRisuSave(await fs.readFile(path.join(dir, filename)));
                withTransaction(sqliteDb, () => {
                    // Recheck after I/O in case another request imported and then deleted this snapshot.
                    if (kvGet(MANUAL_IMPORTED_PREFIX + filename)) return;
                    if (kvSize(manualSnapshotKey(filename)) == null) {
                        kvSetChunked(manualSnapshotKey(filename), Buffer.from(encodeRisuSaveLegacy(database)));
                        writeManualNote(filename, getBackupNote(notes, 'manual', filename));
                    }
                    kvSet(MANUAL_IMPORTED_PREFIX + filename, Buffer.from('1'));
                });
            } catch (error) {
                logger.warn(`[Manual snapshot] Could not import ${filename}:`, error?.message || error);
            }
        }
    }

    return {
        MANUAL_SNAPSHOT_FILENAME_REGEX,
        MANUAL_SNAPSHOT_PREFIX,
        MANUAL_NOTE_PREFIX,
        manualSnapshotKey,
        readManualNote,
        writeManualNote,
        saveManualSnapshot,
        importManualSnapshotFiles,
    };
}

export { createManualSnapshotStore };
