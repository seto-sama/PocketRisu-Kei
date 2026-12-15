import { forageStorage } from '../globalApi.svelte'
import { apiRequestError } from '../network/apiError'
import { readProgressiveJson } from '../network/ndjson'
import { saveRequestPolicy } from '../storage/storageRequest'

export interface BackupSchedule {
    enabled: boolean
    serverDays: number
    snapshotDays: number
}

export interface BackupPathInfo {
    path: string
    default: string
    isDefault: boolean
}

export interface SnapshotLimits {
    maxCount: number
    maxBytes: number
    currentCount: number
    currentBytes: number
    logicalBytes: number
    bounds: { minCount: number; maxCount: number; minBytes: number; maxBytes: number }
    defaults: { count: number; bytes: number }
}
export interface BackupSettings {
    bootReminder: boolean
    schedule: BackupSchedule
    directory: BackupPathInfo
    snapshots: SnapshotLimits
}
export type BackupPolicy = Pick<BackupSettings, 'bootReminder' | 'schedule'>
export type BackupSettingsPatch = {
    bootReminder?: boolean
    schedule?: Partial<BackupSchedule>
    directory?: { path: string }
    snapshots?: Partial<Pick<SnapshotLimits, 'maxCount' | 'maxBytes'>>
}
export interface Snapshot {
    kind: 'automatic' | 'manual'
    id: string
    size: number
    timestamp: number
    note: string
}

// Cached so the backup tab's first paint isn't empty.
export const lastBackupSettings: Partial<BackupSettings> = {}
const target = (snapshot: Pick<Snapshot, 'kind' | 'id'>) =>
    `snapshots/${snapshot.kind}/${encodeURIComponent(snapshot.id)}`
const fetchBackup = (path: string, init: RequestInit = {}) =>
    forageStorage.realStorage.authFetch('/api/backup/' + path, init, saveRequestPolicy())

async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
    const response = await fetchBackup(path, {
        method,
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (!response.ok) throw await apiRequestError(response)
    return response.json()
}

export async function getBackupSettings(): Promise<BackupSettings> {
    const settings = await request<BackupSettings>('settings')
    Object.assign(lastBackupSettings, settings)
    return settings
}
export async function getBackupPolicy(): Promise<BackupPolicy> {
    const settings = await request<BackupPolicy>('settings?scope=policy')
    Object.assign(lastBackupSettings, settings)
    return settings
}
export async function patchBackupSettings(patch: BackupSettingsPatch) {
    const settings = await request<BackupSettings & { removed: number }>('settings', 'PATCH', patch)
    Object.assign(lastBackupSettings, settings)
    return settings
}
export async function listSnapshots({
    kind,
    signal,
    onEntries,
}: {
    kind?: Snapshot['kind']
    signal?: AbortSignal
    onEntries?: (entries: Snapshot[]) => void
} = {}): Promise<Snapshot[]> {
    const response = await fetchBackup('snapshots' + (kind ? `?kind=${kind}` : ''), {
        signal,
        headers: { accept: 'application/x-ndjson' },
    })
    const snapshots: Snapshot[] = []
    await readProgressiveJson<{ snapshots: Snapshot[] }>(
        response,
        data => {
            snapshots.push(...data.snapshots)
            onEntries?.(data.snapshots)
        },
        'Failed to load snapshots',
    )
    return snapshots
}
export async function createSnapshot(note: string): Promise<Snapshot> {
    return (await request<{ snapshot: Snapshot }>('snapshots', 'POST', { note })).snapshot
}
export const deleteSnapshot = (snapshot: Snapshot) => request(target(snapshot), 'DELETE')
export const restoreSnapshot = (snapshot: Snapshot) => request(target(snapshot) + '/restore', 'POST')
export async function setSnapshotNote(snapshot: Snapshot, note: string): Promise<Snapshot> {
    return (await request<{ snapshot: Snapshot }>(target(snapshot), 'PATCH', { note })).snapshot
}
export async function updateServerBackupNote(filename: string, note: string): Promise<string> {
    return (await request<{ note: string }>('server/' + encodeURIComponent(filename), 'PATCH', { note })).note
}
