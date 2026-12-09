import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { withTransaction } from './sqlite.js';
import { patchSnapshotLimits } from './snapshots.js';

const REMINDER_KEY = 'config/boot-backup-reminder';
const SCHEDULE_KEY = 'config/backup-schedule';
const MANAGED_ROOTS = new Set(['server', 'dist', 'scripts', 'bin', 'node_modules']);
const badRequest = message => Object.assign(new Error(message), { statusCode: 400 });

function checkPatch(value, fields) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key))) {
        throw badRequest('Invalid backup settings patch');
    }
}

function createBackupSettings({ sqliteDb, kvGet, kvSet, snapshots, backupLocation, queueStorageOperation }) {
    const { backupState, DEFAULT_BACKUPS_DIR, BACKUP_PATH_CONFIG_KEY } = backupLocation;
    const days = value => Math.min(365, Math.max(0, Math.floor(Number(value) || 0)));
    function readSchedule() {
        try {
            const value = JSON.parse(Buffer.from(kvGet(SCHEDULE_KEY) ?? '{}').toString('utf8'));
            return { enabled: !!value.enabled, serverDays: days(value.serverDays), snapshotDays: days(value.snapshotDays) };
        } catch { return { enabled: false, serverDays: 0, snapshotDays: 0 }; }
    }
    function readPolicy() {
        return {
            bootReminder: Buffer.from(kvGet(REMINDER_KEY) ?? '').toString('utf8').trim() === '1',
            schedule: readSchedule(),
        };
    }
    function read() {
        return {
            ...readPolicy(),
            directory: { path: backupState.backupsDir, default: DEFAULT_BACKUPS_DIR, isDefault: backupState.backupsDir === DEFAULT_BACKUPS_DIR },
            snapshots: snapshots.limitSettings(),
        };
    }
    async function patch(input) {
        checkPatch(input, ['bootReminder', 'schedule', 'directory', 'snapshots']);
        return queueStorageOperation(async () => {
            const schedule = readSchedule();
            if (Object.hasOwn(input, 'bootReminder') && typeof input.bootReminder !== 'boolean') throw badRequest('bootReminder must be a boolean');
            if (Object.hasOwn(input, 'schedule')) {
                checkPatch(input.schedule, ['enabled', 'serverDays', 'snapshotDays']);
                for (const [key, value] of Object.entries(input.schedule)) {
                    if (key === 'enabled' ? typeof value !== 'boolean'
                        : typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 365) {
                        throw badRequest(`Invalid backup schedule ${key}`);
                    }
                    schedule[key] = value;
                }
            }
            let limits;
            if (Object.hasOwn(input, 'snapshots')) {
                checkPatch(input.snapshots, ['maxCount', 'maxBytes']);
                limits = patchSnapshotLimits(input.snapshots, snapshots.getSnapshotLimits());
            }
            let directory;
            if (Object.hasOwn(input, 'directory')) {
                checkPatch(input.directory, ['path']);
                if (typeof input.directory.path !== 'string' || !input.directory.path.trim()) throw badRequest('Path required');
                directory = path.resolve(input.directory.path.trim());
                const relative = path.relative(process.cwd(), directory);
                if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
                    && MANAGED_ROOTS.has(relative.split(path.sep)[0]))) {
                    throw badRequest('Backup path cannot be inside app-managed files');
                }
                const probe = path.join(directory, `.risu-write-probe-${randomUUID()}`);
                try {
                    await fs.mkdir(directory, { recursive: true });
                    await fs.writeFile(probe, '', { flag: 'wx' });
                    await fs.rm(probe);
                } catch (error) { throw badRequest('Path is not writable: ' + error.message); }
            }
            let removed = 0;
            withTransaction(sqliteDb, () => {
                if (Object.hasOwn(input, 'bootReminder')) kvSet(REMINDER_KEY, Buffer.from(input.bootReminder ? '1' : '0'));
                if (input.schedule) kvSet(SCHEDULE_KEY, Buffer.from(JSON.stringify(schedule)));
                if (directory) kvSet(BACKUP_PATH_CONFIG_KEY, Buffer.from(directory));
                if (limits) removed = snapshots.setLimits(limits);
            });
            if (directory && directory !== backupState.backupsDir) {
                backupState.backupsDir = directory;
                await snapshots.migrateLegacySnapshots();
            }
            return { ...read(), removed };
        });
    }
    return { read, readPolicy, patch };
}

export { createBackupSettings };
