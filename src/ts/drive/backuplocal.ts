import { formatBytes } from '../util/bytes'
import { alertClear, alertConfirm, alertConfirmMulti, alertError, alertProgress, alertWait, waitAlert, notifySuccess } from "../alert.svelte";
import { forageStorage, requestImmediateSave } from "../globalApi.svelte";
import { getSyncClientId, type BackupProgress, type BackupRestoreResult, type ExportBackupOptions } from "../storage/nodeStorage";
import { language } from "src/lang";
import { apiRequestError } from "../network/apiError";
import { selectFileByDom } from "../util";
import { fetchWithRequestTimeout } from '../../../shared/requestTimeout.mjs'
import { saveRequestPolicy } from '../storage/storageRequest'

async function flushClientDatabaseChanges() {
    await requestImmediateSave({ requireSuccess: true });
}

function showBackupProgress(title: string, progress: BackupProgress) {
    if (progress.stage === 'saving' || progress.stage === 'preparing') {
        alertWait(progress.stage === 'saving' ? language.backupLocalSaving : language.backupLocalPreparing, title)
    } else {
        const message = progress.stage === 'compressing'
            ? language.backupLocalCompressing
            : progress.stage === 'writing'
                ? language.serverBackupSaving
                : language.backupLocalPreparing
        const bytes = progress.stage === 'compressing' ? progress.backupBytes : progress.totalBytes
        const percent = progress.totalBytes > 0 ? Math.floor(progress.bytes / progress.totalBytes * 100) : 0
        alertProgress(message, percent, { title, detail: formatBytes(bytes) })
    }
}

async function downloadLocalBackup(options?: ExportBackupOptions) {
    const title = options?.mode === 'settings' ? language.backupSettingsOnly
        : options?.mode === 'partial' ? language.savePartialLocalBackup
            : options?.target === 'upstream' ? language.saveBackupForUpstream
                : language.backupLocal
    alertWait(language.backupLocalSaving, title)
    await flushClientDatabaseChanges();
    return await forageStorage.downloadBackupExport(options, (progress) => showBackupProgress(title, progress))
}


export async function SaveLocalBackup(options?: ExportBackupOptions){
    try {
        const result = await downloadLocalBackup(options)
        notifySuccess(language.browserDownloadStarted, result.missingAssets.length
            ? { description: language.backupMissingAssets(result.missingAssets.join('\n')) }
            : undefined)
        return result
    } catch (error) {
        alertError(error)
    }
}

export async function SaveSettingsOnlyBackup(){
    let includeModuleAssets = true
    try {
        alertWait(language.backupLocalSaving, language.backupSettingsOnly)
        await flushClientDatabaseChanges();
        alertWait(language.backupSettingsOnlyEstimating, language.backupSettingsOnly)
        const estimate = await forageStorage.settingsBackupEstimate()
        alertClear()

        const baseBytes = estimate.dbBytes + estimate.pluginStorageBytes + estimate.baseAssets.bytes
        if(estimate.moduleAssets.count > 0){
            const choice = await alertConfirmMulti(
                language.backupSettingsOnly,
                [
                    language.backupSettingsOnlyWithModuleAssets(
                        formatBytes(baseBytes + estimate.moduleAssets.bytes),
                    ),
                    language.backupSettingsOnlyWithoutModuleAssets(formatBytes(baseBytes)),
                ],
                language.backupSettingsOnlyBreakdown(
                    formatBytes(baseBytes),
                    estimate.moduleAssets.moduleCount,
                    estimate.moduleAssets.count,
                    formatBytes(estimate.moduleAssets.bytes),
                ),
            )
            if(choice !== 0 && choice !== 1) return
            includeModuleAssets = choice === 0
        }
        else if(!(await alertConfirm(language.backupSettingsOnlyConfirm(formatBytes(baseBytes))))){
            return
        }

        await downloadLocalBackup({
            mode: 'settings',
            moduleAssets: includeModuleAssets,
        })
        notifySuccess(language.browserDownloadStarted, includeModuleAssets ? undefined : {
            description: language.backupSettingsOnlyModuleAssetsSkipped,
        })
    }
    catch(error){
        alertClear()
        console.error(error)
        alertError(language.backupSettingsOnlyFailed)
    }
}

export async function SaveLocalBackupForUpstream(){
    await SaveLocalBackup({ target: 'upstream' })
}

export async function SavePartialLocalBackup(){
    const firstConfirm = await alertConfirm(language.partialBackupFirstConfirm)
    
    if (!firstConfirm) {
        return
    }
    
    const secondConfirm = await alertConfirm(language.partialBackupSecondConfirm)
    
    if (!secondConfirm) {
        return
    }

    await SaveLocalBackup({ mode: 'partial' })
}

export async function finishBackupRestore(result: BackupRestoreResult) {
    const failures = [
        result.coldStorageFailed ? `${result.coldStorageFailed} character(s)` : '',
        result.pluginStorageColdFailed ? `${result.pluginStorageColdFailed} plugin storage item(s)` : '',
    ].filter(Boolean).join(' and ')
    const warnings = [
        failures ? `${failures} could not be restored from cold storage.` : '',
        result.skippedSaveBlocks?.length ? `RisuAI SaveKV data is not supported and was left out: ${result.skippedSaveBlocks.join(', ')}.` : '',
    ].filter(Boolean).join(' ')
    if (warnings) {
        alertError(`Warning: ${warnings} The restored save may be incomplete. The app will now reload.`)
        await waitAlert()
    } else {
        alertWait("Success, Refreshing your app.");
    }
    location.search = ''
    location.reload()
}

export async function LoadLocalBackup(){
    try {
        const [file] = await selectFileByDom(['bin']);
        if (!file) return;
        if (!(await confirmRestore(file.name, { description: language.backupSelectedFile(file.name) }))) return;
        const message = language.backupLocalRestoring;
        const title = language.loadBackupLocal;
        alertWait(message, title);
        const result = await forageStorage.importBackup(file, (loaded, total) => {
            if (total > 0) {
                alertProgress(message, loaded / total * 100, { title })
            } else {
                alertWait(message, title)
            }
        })
        await finishBackupRestore(result)
    } catch (error) {
        alertError(error)
    }
}

export async function SaveServerBackup(note = '') {
    try {
        alertWait(language.backupLocalSaving, language.serverBackupSave)
        await flushClientDatabaseChanges();
        const result = await forageStorage.saveServerBackup(note, (progress) => {
            showBackupProgress(language.serverBackupSave, progress)
        })
        notifySuccess(language.serverBackupSaveSuccess(result.filename, formatBytes(result.size)))
        return result
    } catch (error) {
        alertError(error)
        return null
    }
}

async function createManualSnapshot(note: string, flush = true) {
    if (flush) await flushClientDatabaseChanges();
    alertWait(language.manualSnapshotSaving, language.manualSnapshotCreate)
    const auth = await forageStorage.createAuth()
    const res = await fetchWithRequestTimeout(signal => fetch('/api/database/manual-snapshots', {
        method: 'POST',
        headers: { 'risu-auth': auth, 'x-sync-client-id': getSyncClientId(), 'content-type': 'application/json' },
        body: JSON.stringify({ note }),
        signal,
    }), saveRequestPolicy())
    if (!res.ok) {
        throw await apiRequestError(res, 'Manual snapshot failed')
    }
    return await res.json()
}

export async function confirmRestore(source: string, options: { description?: string, flush?: boolean } = {}): Promise<boolean> {
    if (!(await alertConfirm(language.backupLoadConfirm, options.description))) return false
    if (!(await alertConfirm(language.backupLoadConfirm2, options.description))) return false
    try {
        await createManualSnapshot(language.preRestoreSnapshotNote(source), options.flush)
        return true
    } catch (error) {
        console.error(error)
        // Restoring may be the only way out of a broken database, so a failed snapshot must not block it.
        return await alertConfirm(language.preRestoreSnapshotFailed, error instanceof Error ? error.message : String(error))
    }
}

export async function SaveManualSnapshot(note = '') {
    try {
        const json = await createManualSnapshot(note)
        notifySuccess(language.manualSnapshotSaveSuccess(json?.snapshot?.filename ?? 'snapshot'))
        return json
    } catch (error) {
        console.error(error)
        alertError(error instanceof Error ? error.message : 'Manual snapshot failed')
        return null
    }
}
