import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createBackupSettings } from './backupSettings.js'
import * as database from './db.js'
import { isBusyError, openDatabase } from './sqlite.js'
import { createAppDataStore } from './appDataStore.js'
import { createSnapshotService } from './snapshots.js'
import { encodeRisuSave } from './utils/risuSave.js'
import { setBackupNote } from './backupNotes.js'

const { db: sqliteDb, kvGet, kvDel, kvList, snapshotSetUsage, gcChunks } = database
let backupsDir: string

function createServices() {
  const appDataStore = createAppDataStore(sqliteDb)
  const logger = { warn: () => {} }
  const backupLocation = {
    backupState: { backupsDir },
    DEFAULT_BACKUPS_DIR: backupsDir,
    BACKUP_PATH_CONFIG_KEY: 'test/backup-path',
  }
  const dependencies = {
    ...database,
    sqliteDb,
    backupLocation,
    logger,
    appDataStore,
    normalizeLegacyDatabaseProjection: (value: any) => ({ database: value }),
    syncTrashRetention() {},
    queueStorageOperation: async (operation: () => unknown) => operation(),
  }
  const snapshots = createSnapshotService(dependencies)
  const settings = createBackupSettings({ ...dependencies, snapshots })
  return {
    ...snapshots,
    appDataStore,
    bookmarkStore: appDataStore.bookmarkStore,
    setPath: (path: string) => settings.patch({ directory: { path } }),
  }
}

function syntheticDatabase(lastMessage: string, count = 400) {
  const message = Array.from({ length: count }, (_, index) => ({
    chatId: `m${index}`,
    role: 'user',
    data: `synthetic message ${index} `.repeat(40),
  }))
  message.push({ chatId: 'last', role: 'char', data: lastMessage })
  return { characters: [{ chaId: 'c', chats: [{ id: 'chat', message }] }] }
}

beforeEach(() => {
  backupsDir = mkdtempSync(join(tmpdir(), 'manual-snapshots-'))
  const store = createAppDataStore(sqliteDb)
  store.replaceFromProjection({ characters: [] })
  store.bookmarkStore.replaceCatalog({ entries: [] })
})

afterEach(() => {
  for (const prefix of [
    'database/manual-',
    'database/dbbackup-',
    'manual-snapshot-note/',
    'manual-snapshot-imported/',
  ]) {
    for (const key of kvList(prefix)) kvDel(key)
  }
  kvDel('test/backup-path')
  kvDel('migration/snapshots-2.4.1')
  rmSync(backupsDir, { recursive: true, force: true })
})

it('stores manual snapshots as chunks shared with earlier snapshots', async () => {
  const fixture = createServices()
  fixture.appDataStore.replaceFromProjection(syntheticDatabase('first'))
  const first = await fixture.create()
  fixture.appDataStore.replaceFromProjection(syntheticDatabase('second'))
  const second = await fixture.create('kept')
  expect(await fixture.setNote('manual', second.id, 'updated')).toMatchObject({ note: 'updated' })
  const key = (snapshot: any) => `database/manual-${snapshot.id}`
  const single = snapshotSetUsage([key(first)]).bytes
  expect(snapshotSetUsage([key(first), key(second)]).bytes).toBeLessThan(single * 1.5)
  expect([...fixture.list('manual')].map((snapshot: any) => snapshot.note)).toEqual(['updated', ''])
})

it('imports each legacy snapshot file once, retrying failures and keeping files and notes', async () => {
  const dir = join(backupsDir, 'snapshot')
  mkdirSync(dir)
  const file = join(dir, 'dbbackup-123.bin')
  writeFileSync(file, 'unreadable')
  setBackupNote(backupsDir, 'manual', 'dbbackup-123.bin', 'legacy note')
  const fixture = createServices()
  await fixture.migrateLegacySnapshots()
  expect([...fixture.list('manual')]).toEqual([])
  writeFileSync(file, await encodeRisuSave(syntheticDatabase('legacy', 1)))
  await fixture.migrateLegacySnapshots()
  expect([...fixture.list('manual')]).toMatchObject([{ id: 'dbbackup-123.bin', note: 'legacy note', timestamp: 12300 }])
  await fixture.restore('manual', 'dbbackup-123.bin')
  expect(fixture.appDataStore.exportProjection({ includeMessages: true })).toMatchObject(syntheticDatabase('legacy', 1))
  expect(existsSync(file)).toBe(true)
  const nextDirectory = mkdtempSync(join(tmpdir(), 'manual-snapshots-moved-'))
  try {
    mkdirSync(join(nextDirectory, 'snapshot'))
    writeFileSync(
      join(nextDirectory, 'snapshot', 'dbbackup-234.bin'),
      await encodeRisuSave(syntheticDatabase('other directory', 1)),
    )
    await fixture.setPath(nextDirectory)
    expect([...fixture.list('manual')].map((snapshot: any) => snapshot.id)).toEqual([
      'dbbackup-234.bin',
      'dbbackup-123.bin',
    ])
    await fixture.setPath(backupsDir)
  } finally {
    rmSync(nextDirectory, { recursive: true, force: true })
  }
  await fixture.remove('manual', 'dbbackup-123.bin')
  await fixture.migrateLegacySnapshots()
  expect([...fixture.list('manual')].map((snapshot: any) => snapshot.id)).toEqual(['dbbackup-234.bin'])
})

it('restores automatic and promoted snapshots with their captured bookmarks and reclaims deleted chunks', async () => {
  const fixture = createServices()
  fixture.appDataStore.replaceFromProjection(syntheticDatabase('original'))
  const target = { characterId: 'c', chatId: 'chat', messageId: 'last' }
  fixture.bookmarkStore.upsertBookmarkEntry({ ...target, name: 'captured bookmark' })
  const expected = fixture.appDataStore.exportProjection({ includeMessages: true })
  fixture.createBackupAndRotate()
  const [key] = kvList('database/dbbackup-')
  fixture.appDataStore.replaceFromProjection(syntheticDatabase('changed'))
  fixture.bookmarkStore.removeBookmarkEntry(target)
  await fixture.restore('automatic', key.slice('database/'.length))
  expect(fixture.appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
  expect(fixture.bookmarkStore.catalog().entries).toMatchObject([{ ...target, name: 'captured bookmark' }])
  fixture.bookmarkStore.removeBookmarkEntry(target)
  const snapshot = await fixture.setNote('automatic', key.slice('database/'.length), 'preserved')
  expect(kvGet(key)).toBeNull()
  fixture.appDataStore.replaceFromProjection(syntheticDatabase('changed again'))
  await fixture.restore('manual', snapshot.id)
  expect(fixture.appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
  expect(fixture.bookmarkStore.catalog().entries).toMatchObject([{ ...target, name: 'captured bookmark' }])
  await fixture.remove('manual', snapshot.id)
  gcChunks()
  expect(snapshotSetUsage([key, `database/manual-${snapshot.id}`]).bytes).toBe(0)
  expect(sqliteDb.prepare('SELECT COUNT(*) AS n FROM bones').get().n).toBe(0)
})

it('keeps the snapshot worker from committing between reading and storing a snapshot', async () => {
  const { appDataStore, create } = createServices()
  using worker = openDatabase(sqliteDb.location()!, { timeout: 0 })
  const exportProjection = appDataStore.exportProjection
  let workerError: any
  appDataStore.exportProjection = ((options: any) => {
    const projection = exportProjection(options)
    try {
      worker.exec("INSERT INTO kv (key, value) VALUES ('test/worker', x'00')")
    } catch (error) {
      workerError = error
    }
    return projection
  }) as typeof exportProjection
  expect(await create('manual')).toMatchObject({ note: 'manual' })
  expect(isBusyError(workerError)).toBe(true)
})
