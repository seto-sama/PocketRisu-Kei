import { migrateLegacySnapshots } from './migrations/snapshots.js';
import { withTransaction } from './sqlite.js';
import { encodeSnapshotRecord } from './snapshotFormat.js';
import { normalizeBackupNote } from './backupNotes.js';

const MANUAL_SNAPSHOT_FILENAME_REGEX = /^dbbackup-\d+\.bin$/;
const MANUAL_SNAPSHOT_PREFIX = 'database/manual-';
const MANUAL_NOTE_PREFIX = 'manual-snapshot-note/';

function createManualSnapshotStore({
    sqliteDb,
    kvGet,
    kvSet,
    kvSetChunked,
    kvDel,
    kvSize,
    kvList,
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

    function saveManualSnapshot(record, note, timestamp = Date.now()) {
        const blob = encodeSnapshotRecord(record);
        let tick = Math.round(timestamp / 100);
        while (kvSize(manualSnapshotKey(`dbbackup-${tick}.bin`)) != null) tick += 1;
        const filename = `dbbackup-${tick}.bin`;
        return withTransaction(sqliteDb, () => {
            kvSetChunked(manualSnapshotKey(filename), Buffer.from(blob));
            return { filename, size: blob.length, timestamp: tick * 100, note: writeManualNote(filename, note) };
        });
    }

    return {
        MANUAL_SNAPSHOT_FILENAME_REGEX,
        MANUAL_SNAPSHOT_PREFIX,
        MANUAL_NOTE_PREFIX,
        manualSnapshotKey,
        readManualNote,
        writeManualNote,
        saveManualSnapshot,
        migrateLegacySnapshots: () => migrateLegacySnapshots({
            sqliteDb, kvGet, kvSet, kvSetChunked, kvSize, kvList, backupLocation, logger,
            filenamePattern: MANUAL_SNAPSHOT_FILENAME_REGEX, manualSnapshotKey, writeManualNote,
        }),
    };
}

export { createManualSnapshotStore };
