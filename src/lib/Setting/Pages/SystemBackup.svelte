<script lang="ts">
    import { formatBytes } from 'src/ts/util/bytes'
    import { onDestroy, onMount } from 'svelte'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Alert from '../../UI/components/Alert.svelte'
    import Dialog from '../../UI/components/Dialog.svelte'
    import Input from '../../UI/components/Input.svelte'
    import ServerBackupList from 'src/lib/Setting/ServerBackupList.svelte'
    import SettingItemRow from 'src/lib/Setting/Wrappers/SettingItemRow.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import SettingRenderer from 'src/lib/Setting/SettingRenderer.svelte'
    import IconButton from '../../UI/components/IconButton.svelte'
    import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
    import InlineRenameAction from '../../UI/components/InlineRenameAction.svelte'
    import BackupNoteEditor from 'src/lib/Setting/BackupNoteEditor.svelte'
    import type { SettingItem } from 'src/ts/setting/types'
    import {
        CameraIcon,
        SaveIcon,
        DownloadIcon,
        UploadIcon,
        RotateCcwIcon,
        FolderIcon,
        TriangleAlertIcon,
        TrashIcon,
        DatabaseIcon,
        TruckIcon,
        SettingsIcon,
    } from '@lucide/svelte'
    import { alertConfirm, alertError, alertWait, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import { forageStorage } from 'src/ts/globalApi.svelte'
    import { getCurrentLocale, language } from 'src/lang'
    import {
        LoadLocalBackup,
        SaveLocalBackup,
        SaveLocalBackupForUpstream,
        SaveManualSnapshot,
        SavePartialLocalBackup,
        SaveSettingsOnlyBackup,
        SaveServerBackup,
        confirmRestore,
    } from 'src/ts/drive/backuplocal'
    import { exportAsDataset } from 'src/ts/storage/exportAsDataset'
    import { readProgressiveJson } from 'src/ts/network/ndjson'
    import {
        getBackupSettings,
        patchBackupSettings,
        listSnapshots,
        setSnapshotNote,
        deleteSnapshot as deleteStoredSnapshot,
        restoreSnapshot as restoreStoredSnapshot,
        lastBackupSettings,
        type BackupPathInfo,
        type BackupSchedule,
        type BackupSettings,
        type BackupSettingsPatch,
        type Snapshot,
        type SnapshotLimits,
    } from 'src/ts/drive/backupSettings'

    const SNAPSHOT_PAGE_SIZE = 20
    const snapshotKinds = ['automatic', 'manual'] as const
    let allSnapshots = $state<Snapshot[]>([])
    let snapshotsShown = $state({ automatic: SNAPSHOT_PAGE_SIZE, manual: SNAPSHOT_PAGE_SIZE })
    let noteEditorOpen = $state(false)
    let noteEditorTarget = $state<Snapshot | null>(null)
    let snapshotLoading = $state(true)
    let snapshotError = $state<string | null>(null)
    let settingsLoading = $state(true)
    let settingsReady = $state(false)
    let settingsError = $state<string | null>(null)
    const activeStreams = new Map<string, AbortController>()

    let pathInfo = $state<BackupPathInfo | null>(lastBackupSettings.directory ?? null)
    let pathDialogOpen = $state(false)
    let pathDraft = $state('')
    let pathDialogError = $state<string | null>(null)
    let pathDialogBusy = $state(false)
    let componentDestroyed = false

    let backupListEl = $state<ServerBackupList | undefined>(undefined)
    let backupSaving = $state(false)
    let manualSnapshotSaving = $state(false)
    let createNoteEditorOpen = $state(false)
    let createNoteTarget = $state<'snapshot' | 'server'>('snapshot')

    let limits = $state<SnapshotLimits | null>(lastBackupSettings.snapshots ?? null)
    let limitsDialogOpen = $state(false)
    let limitsDraftCount = $state('')
    let limitsDraftMB = $state('')
    let limitsDialogError = $state<string | null>(null)
    let limitsDialogBusy = $state(false)

    let bootReminder = $state(lastBackupSettings.bootReminder ?? false)
    let scheduleSaving = $state(false)
    let scheduleEnabled = $state(lastBackupSettings.schedule?.enabled ?? false)
    let scheduleServerDays = $state(lastBackupSettings.schedule?.serverDays ?? 0)
    let scheduleSnapshotDays = $state(lastBackupSettings.schedule?.snapshotDays ?? 0)
    const backupScheduleTarget = {
        get bootReminder() {
            return bootReminder
        },
        set bootReminder(value: boolean) {
            bootReminder = value
            void saveBootReminder(value)
        },
        get enabled() {
            return scheduleEnabled
        },
        set enabled(value: boolean) {
            setScheduleEnabled(value)
        },
        get serverDays() {
            return scheduleServerDays
        },
        set serverDays(value: number) {
            scheduleServerDays = value
        },
        get snapshotDays() {
            return scheduleSnapshotDays
        },
        set snapshotDays(value: number) {
            scheduleSnapshotDays = value
        },
    }

    const scheduleServerItem: SettingItem = {
        id: 'backup.schedule.server',
        type: 'number',
        fallbackLabel: language.backupScheduleServer,
        bindPath: 'serverDays',
        condition: () => scheduleEnabled,
        options: {
            min: 0,
            max: 365,
            suffix: language.backupScheduleDaysSuffix,
            disabled: () => !settingsReady || scheduleSaving,
            onCommit: value => saveBackupSchedule({ serverDays: value }),
        },
    }
    const scheduleSnapshotItem: SettingItem = {
        id: 'backup.schedule.snapshot',
        type: 'number',
        fallbackLabel: language.backupScheduleSnapshot,
        bindPath: 'snapshotDays',
        condition: () => scheduleEnabled,
        options: {
            min: 0,
            max: 365,
            suffix: language.backupScheduleDaysSuffix,
            disabled: () => !settingsReady || scheduleSaving,
            onCommit: value => saveBackupSchedule({ snapshotDays: value }),
        },
    }
    const backupNowItem = {
        id: 'backup.create.now',
        type: 'button' as const,
        fallbackLabel: language.backupCreateNow,
    }
    const bootReminderItem: SettingItem = {
        id: 'backup.boot.reminder',
        type: 'check' as const,
        fallbackLabel: language.backupBootReminder,
        helpKey: 'bootBackupReminder' as const,
        bindPath: 'bootReminder',
        options: { disabled: () => !settingsReady || scheduleSaving },
    }
    const scheduleToggleItem: SettingItem = {
        id: 'backup.schedule.enabled',
        type: 'check' as const,
        fallbackLabel: language.backupScheduleEnabled,
        helpKey: 'autoBackupSchedule' as const,
        bindPath: 'enabled',
        options: { disabled: () => !settingsReady || scheduleSaving },
    }
    const backupScheduleItems = [bootReminderItem, scheduleToggleItem, scheduleServerItem, scheduleSnapshotItem]

    // Check free space on the backup destination, which may be on another mount than save/.
    let diskFree = $state<number | null>(null)
    let diskTotal = $state<number | null>(null)
    let estimatedBackupSize = $state<number | null>(null)

    const diskUsedPct = $derived(
        diskFree != null && diskTotal != null && diskTotal > 0 ? ((diskTotal - diskFree) / diskTotal) * 100 : null,
    )
    const diskUsageLevel = $derived<'none' | 'warn' | 'crit'>(
        diskUsedPct == null ? 'none' : diskUsedPct >= 95 ? 'crit' : diskUsedPct >= 90 ? 'warn' : 'none',
    )
    const insufficientForBackup = $derived(
        estimatedBackupSize != null && diskFree != null && estimatedBackupSize > diskFree,
    )

    async function loadStream(
        key: string,
        load: (signal: AbortSignal) => Promise<unknown>,
        onSettled: (error: string | null) => void = () => {},
    ) {
        activeStreams.get(key)?.abort()
        const controller = new AbortController()
        activeStreams.set(key, controller)
        let error: string | null = null
        try {
            await load(controller.signal)
        } catch (err) {
            error = err instanceof Error ? err.message : String(err)
        }
        if (activeStreams.get(key) !== controller) return
        activeStreams.delete(key)
        onSettled(error)
    }

    function loadSnapshots() {
        snapshotLoading = true
        snapshotError = null
        allSnapshots = []
        snapshotsShown = { automatic: SNAPSHOT_PAGE_SIZE, manual: SNAPSHOT_PAGE_SIZE }
        return loadStream(
            'snapshots',
            signal =>
                listSnapshots({
                    signal,
                    onEntries: entries => {
                        if (!signal.aborted) allSnapshots.push(...entries)
                    },
                }),
            error => {
                snapshotLoading = false
                snapshotError = error
            },
        )
    }

    async function deleteSnapshot(snap: Snapshot) {
        const when = new Date(snap.timestamp).toLocaleString(getCurrentLocale())
        if (!(await alertConfirm(language.backupSnapshotDeleteConfirm(when)))) return
        try {
            await deleteStoredSnapshot(snap)
            notifySuccess(language.backupSnapshotDeleted)
            await refreshSnapshots()
        } catch (err) {
            alertError(language.backupSnapshotDeleteFailed + ': ' + (err instanceof Error ? err.message : String(err)))
        }
    }

    function openSnapshotNote(snapshot: Snapshot) {
        noteEditorTarget = snapshot
        noteEditorOpen = true
    }

    async function saveSnapshotNote(value: string) {
        if (!noteEditorTarget) return
        if (noteEditorTarget.kind === 'automatic' && !value.trim()) throw new Error(language.backupNoteRequired)
        await setSnapshotNote(noteEditorTarget, value)
        await refreshSnapshots()
    }

    async function restoreSnapshot(snap: Snapshot) {
        // Flushing can rotate away the automatic snapshot being restored.
        if (
            !(await confirmRestore(new Date(snap.timestamp).toLocaleString(getCurrentLocale()), {
                flush: snap.kind !== 'automatic',
            }))
        )
            return
        alertWait(language.serverBackupRestoring)
        try {
            await restoreStoredSnapshot(snap)
            notifySuccess('Loaded backup')
            location.search = ''
            location.reload()
        } catch (err) {
            alertError(err instanceof Error ? err.message : String(err))
        }
    }

    function applySettings(settings: BackupSettings) {
        pathInfo = settings.directory
        bootReminder = settings.bootReminder
        applySchedule(settings.schedule)
        limits = settings.snapshots
    }

    async function loadSettings() {
        settingsLoading = true
        settingsReady = false
        settingsError = null
        try {
            const settings = await getBackupSettings()
            if (componentDestroyed) return
            applySettings(settings)
            settingsReady = true
        } catch (error) {
            settingsError = error instanceof Error ? error.message : String(error)
        } finally {
            settingsLoading = false
        }
    }

    async function updateSettings(patch: BackupSettingsPatch) {
        const settings = await patchBackupSettings(patch)
        applySettings(settings)
        return settings
    }

    function refreshSnapshots() {
        return Promise.all([loadSnapshots(), loadSettings()])
    }

    function openLimitsDialog() {
        if (!limits) return
        limitsDraftCount = String(limits.maxCount)
        limitsDraftMB = String(Math.round(limits.maxBytes / 1024 / 1024))
        limitsDialogError = null
        limitsDialogOpen = true
    }

    async function submitLimits() {
        if (!limits) return
        const c = Math.floor(Number(limitsDraftCount))
        const mb = Math.floor(Number(limitsDraftMB))
        const minC = limits.bounds.minCount
        const maxC = limits.bounds.maxCount
        const minMB = Math.round(limits.bounds.minBytes / 1024 / 1024)
        const maxMB = Math.round(limits.bounds.maxBytes / 1024 / 1024)
        if (!Number.isFinite(c) || c < minC || c > maxC) {
            limitsDialogError = language.backupSnapshotLimitsCountRange(minC, maxC)
            return
        }
        if (!Number.isFinite(mb) || mb < minMB || mb > maxMB) {
            limitsDialogError = language.backupSnapshotLimitsBytesRange(minMB, maxMB)
            return
        }
        limitsDialogBusy = true
        limitsDialogError = null
        try {
            const json = await updateSettings({ snapshots: { maxCount: c, maxBytes: mb * 1024 * 1024 } })
            limitsDialogOpen = false
            notifySuccess(language.backupSnapshotLimitsSuccess(json.removed))
            await loadSnapshots()
        } catch (err) {
            limitsDialogError = err instanceof Error ? err.message : String(err)
        } finally {
            limitsDialogBusy = false
        }
    }

    function openPathDialog() {
        pathDraft = pathInfo?.path ?? ''
        pathDialogError = null
        pathDialogOpen = true
    }

    async function submitPathChange() {
        const trimmed = pathDraft.trim()
        if (!trimmed) {
            pathDialogError = language.backupServerPath
            return
        }
        pathDialogBusy = true
        pathDialogError = null
        try {
            await updateSettings({ directory: { path: trimmed } })
            pathDialogOpen = false
            notifySuccess(language.backupServerPathSuccess)
            backupListEl?.loadBackups()
            void loadSnapshots()
            void loadStats()
        } catch (err) {
            pathDialogError = err instanceof Error ? err.message : String(err)
        } finally {
            pathDialogBusy = false
        }
    }

    function loadStats() {
        diskFree = diskTotal = estimatedBackupSize = null
        return loadStream('stats', async signal => {
            const response = await forageStorage.realStorage.authFetch('/api/database/stats?scope=backup', {
                signal,
                headers: { accept: 'application/x-ndjson' },
            })
            await readProgressiveJson<{
                backupDisk: { free: number | null; total: number | null }
                estimatedBackupSize?: number
            }>(
                response,
                data => {
                    if (signal.aborted) return
                    diskFree = data.backupDisk.free
                    diskTotal = data.backupDisk.total
                    estimatedBackupSize = data.estimatedBackupSize ?? null
                },
                'Failed to load backup stats',
            )
        })
    }

    async function saveBootReminder(next: boolean) {
        scheduleSaving = true
        try {
            await updateSettings({ bootReminder: next })
        } catch (error) {
            bootReminder = lastBackupSettings.bootReminder ?? false
            alertError(error instanceof Error ? error.message : String(error))
        } finally {
            scheduleSaving = false
        }
    }

    function applySchedule(schedule: BackupSchedule) {
        scheduleEnabled = schedule.enabled
        scheduleServerDays = schedule.serverDays
        scheduleSnapshotDays = schedule.snapshotDays
    }

    async function saveBackupSchedule(next: Partial<BackupSchedule>) {
        scheduleSaving = true
        try {
            await updateSettings({ schedule: next })
            notifySuccess(language.backupScheduleSuccess)
        } catch (err) {
            if (lastBackupSettings.schedule) applySchedule(lastBackupSettings.schedule)
            notifyError(language.backupScheduleFailed + ': ' + (err instanceof Error ? err.message : String(err)))
        } finally {
            scheduleSaving = false
        }
    }

    function setScheduleEnabled(next: boolean) {
        scheduleEnabled = next
        saveBackupSchedule({ enabled: next })
    }

    function openCreateNoteEditor(target: 'snapshot' | 'server') {
        createNoteTarget = target
        createNoteEditorOpen = true
    }

    async function createManualSnapshot(note: string) {
        manualSnapshotSaving = true
        try {
            const result = await SaveManualSnapshot(note)
            if (result) {
                await Promise.all([loadSnapshots(), loadStats()])
            }
        } finally {
            manualSnapshotSaving = false
        }
    }

    async function createServerBackup(note: string) {
        backupSaving = true
        try {
            await SaveServerBackup(note)
            backupListEl?.loadBackups()
        } finally {
            backupSaving = false
        }
    }

    async function createBackupWithNote(note: string) {
        if (createNoteTarget === 'snapshot') await createManualSnapshot(note)
        else await createServerBackup(note)
    }

    async function downloadLocal() {
        if (!(await alertConfirm(language.backupConfirm))) return
        SaveLocalBackup()
    }

    async function downloadUpstreamLocal() {
        if (!(await alertConfirm(language.saveBackupForUpstreamConfirm))) return
        SaveLocalBackupForUpstream()
    }

    async function loadInitialData() {
        await loadSettings()
        if (componentDestroyed) return
        void loadSnapshots()
        void loadStats()
    }

    onMount(loadInitialData)

    onDestroy(() => {
        componentDestroyed = true
        for (const controller of activeStreams.values()) controller.abort()
        activeStreams.clear()
    })
</script>

<SettingLayout variant="panel" className="mt-2">
    <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div class="flex items-center gap-2 text-maintext">
            <DatabaseIcon size={16} />
            <span class="font-medium">{language.backupCreateSection}</span>
        </div>
    </div>

    {#if insufficientForBackup}
        <Alert variant="destructive" className="mb-3">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {language.backupServerInsufficient}
        </Alert>
    {:else if diskUsageLevel === 'crit' && diskUsedPct != null}
        <Alert variant="destructive" className="mb-3">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {language.storageDiskUsageHighWarning(diskUsedPct)}
        </Alert>
    {:else if diskUsageLevel === 'warn' && diskUsedPct != null}
        <Alert variant="warning" className="mb-3">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {language.storageDiskUsageHighWarning(diskUsedPct)}
        </Alert>
    {/if}

    <div class="mb-3 [&>*:first-child]:border-t-0">
        <SettingItemRow item={backupNowItem}>
            {#snippet control()}
                <div class="flex items-center gap-2 flex-wrap justify-end">
                    <Button
                        variant="outline"
                        size="sm"
                        onclick={() => openCreateNoteEditor('snapshot')}
                        disabled={manualSnapshotSaving}
                    >
                        <CameraIcon />
                        {language.backupSnapshotShort}
                    </Button>
                    <Button
                        variant="primary"
                        size="sm"
                        onclick={() => openCreateNoteEditor('server')}
                        disabled={backupSaving || insufficientForBackup}
                    >
                        <SaveIcon />
                        {language.backupServer}
                    </Button>
                </div>
            {/snippet}
        </SettingItemRow>
        <SettingRenderer
            items={backupScheduleItems}
            target={backupScheduleTarget}
            layout="row"
            hideFirstDivider={false}
        />
        {#if settingsError}
            <Alert variant="destructive" className="mt-2">
                {#snippet icon()}<TriangleAlertIcon />{/snippet}
                <div class="flex items-center justify-between gap-2">
                    <span>{settingsError}</span>
                    <Button variant="outline" size="sm" onclick={loadSettings}>
                        {language.requestDiagnostics.retry}
                    </Button>
                </div>
            </Alert>
        {/if}
    </div>

    <div class="w-full flex items-center gap-2 p-2 border border-darkborderc/50 rounded-md bg-lightbg/50">
        <FolderIcon size={12} class="text-subtext shrink-0" />
        <span class="text-subtext text-xs shrink-0">{language.backupServerPath}:</span>
        <span class="text-maintext text-xs font-mono truncate flex-1 min-w-0">
            {pathInfo?.path ?? (settingsLoading ? language.loading : '—')}
        </span>
        {#if pathInfo?.isDefault}
            <span class="text-subtext text-xs shrink-0 opacity-60">({language.backupServerPathDefault})</span>
        {/if}
        <Button variant="outline" size="sm" onclick={openPathDialog} disabled={!pathInfo || settingsLoading}>
            {language.backupServerPathChange}
        </Button>
    </div>
</SettingLayout>

<SettingLayout variant="panel">
    <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div class="flex items-center gap-2 text-maintext">
            <SaveIcon size={16} />
            <span class="font-medium">{language.backupServer}</span>
        </div>
    </div>
    <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.backupServerDesc}</p>
    <ServerBackupList bind:this={backupListEl} />
</SettingLayout>

<SettingLayout variant="panel">
    <div class="flex items-center justify-between gap-2 mb-3">
        <div class="flex items-center gap-2 text-maintext">
            <CameraIcon size={16} />
            <span class="font-medium">{language.backupSnapshot}</span>
        </div>
    </div>
    <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.storageBackupsAutoDesc}</p>

    <div
        role="status"
        aria-busy={snapshotLoading || settingsLoading}
        class="flex items-center gap-2 mb-3 p-2 min-h-14 border border-darkborderc/50 rounded-md bg-lightbg/50"
    >
        <div class="flex flex-col gap-0.5 flex-1 min-w-0">
            {#if snapshotLoading || settingsLoading}
                <span class="text-subtext text-xs leading-relaxed">{language.serverBackupLoading}</span>
            {:else if limits}
                <span class="text-subtext text-xs">
                    {language.backupSnapshotLimits(limits.maxCount, limits.maxBytes)}
                </span>
                <span class="text-subtext text-xs opacity-70 wrap-break-word">
                    {language.backupSnapshotLimitsCurrent(
                        limits.currentCount,
                        limits.currentBytes,
                        limits.logicalBytes,
                    )}
                </span>
            {:else}
                <span class="text-subtext text-xs">—</span>
            {/if}
        </div>
        <div class="shrink-0">
            <Button variant="outline" size="sm" onclick={openLimitsDialog} disabled={settingsLoading || !limits}>
                {language.backupSnapshotLimitsChange}
            </Button>
        </div>
    </div>

    {#if snapshotError}
        <Alert variant="destructive">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {snapshotError}
        </Alert>
    {/if}
    {#each snapshotKinds as kind (kind)}
        {@const entries = allSnapshots.filter(snapshot => snapshot.kind === kind)}
        <div class="flex items-center gap-2 text-maintext mb-2" class:mt-4={kind === 'manual'}>
            <span class="text-sm font-medium">
                {kind === 'automatic' ? language.backupSnapshotAutomatic : language.backupSnapshotManual}
            </span>
        </div>
        {#if entries.length === 0 && !snapshotLoading && !snapshotError}
            <EmptyState
                title={kind === 'automatic' ? language.backupSnapshotEmpty : language.manualSnapshotEmpty}
                description=""
                layout="section"
                density="compact"
            />
        {:else if entries.length > 0}
            <SettingLayout variant="list">
                {#each entries.slice(0, snapshotsShown[kind]) as snap (snap.id)}
                    <SettingLayout variant="item" inlineRenameRow>
                        <div class="flex flex-col min-w-0 flex-1">
                            <span class="truncate text-sm text-maintext">
                                {kind === 'automatic'
                                    ? language.backupSnapshotAutomaticEntry
                                    : snap.note || language.backupNoteEmpty}
                            </span>
                            <span class="flex flex-wrap items-center gap-x-1 text-xs text-subtext tabular-nums">
                                <span>{new Date(snap.timestamp).toLocaleString(getCurrentLocale())}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatBytes(snap.size)}</span>
                            </span>
                        </div>
                        {#snippet control()}
                            <IconButtonGroup>
                                <InlineRenameAction
                                    title={kind === 'automatic'
                                        ? language.backupSnapshotPromote
                                        : language.backupNoteEdit}
                                    onclick={() => openSnapshotNote(snap)}
                                />
                                <IconButton
                                    title={language.backupSnapshotRestore}
                                    aria-label={language.backupSnapshotRestore}
                                    onclick={() => restoreSnapshot(snap)}
                                >
                                    <RotateCcwIcon />
                                </IconButton>
                                <IconButton
                                    tone="destructive"
                                    title={language.backupSnapshotDelete}
                                    aria-label={language.backupSnapshotDelete}
                                    onclick={() => deleteSnapshot(snap)}
                                >
                                    <TrashIcon />
                                </IconButton>
                            </IconButtonGroup>
                        {/snippet}
                    </SettingLayout>
                {/each}
            </SettingLayout>
            {#if entries.length > snapshotsShown[kind]}
                <div class="flex justify-center mt-3">
                    <Button variant="outline" size="sm" onclick={() => (snapshotsShown[kind] += SNAPSHOT_PAGE_SIZE)}>
                        {language.systemLogsLoadMore}
                    </Button>
                </div>
            {/if}
        {/if}
    {/each}
</SettingLayout>

<SettingLayout variant="panel">
    <div class="flex items-center gap-2 text-maintext mb-3">
        <DownloadIcon size={16} />
        <span class="font-medium">{language.backupLocal}</span>
    </div>
    <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.backupLocalDesc}</p>

    <div class="flex flex-col gap-3">
        <SettingLayout
            variant="action"
            title={language.backupLocalDownload}
            description={language.help.backupLocalDownloadDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={downloadLocal}>
                    <DownloadIcon />
                    {language.backupLocalDownload}
                </Button>
            {/snippet}
        </SettingLayout>
        <SettingLayout
            variant="action"
            title={language.savePartialLocalBackup}
            description={language.help.migrationPartialBackupDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={SavePartialLocalBackup}>
                    <DownloadIcon />
                    {language.backupLocalPartialDownload}
                </Button>
            {/snippet}
        </SettingLayout>
        <SettingLayout
            variant="action"
            title={language.loadBackupLocal}
            description={language.help.backupLocalRestoreDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={LoadLocalBackup} data-file-picker>
                    <UploadIcon />
                    {language.loadBackupLocal}
                </Button>
            {/snippet}
        </SettingLayout>
    </div>
</SettingLayout>

<SettingLayout variant="panel">
    <div class="flex items-center gap-2 text-maintext mb-3">
        <TruckIcon size={16} />
        <span class="font-medium">{language.migration}</span>
    </div>
    <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.migrationDesc}</p>

    <div class="flex flex-col gap-3">
        <SettingLayout
            variant="action"
            title={language.backupSettingsOnly}
            description={language.help.backupSettingsOnlyDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={SaveSettingsOnlyBackup}>
                    <SettingsIcon />
                    {language.backupSettingsOnly}
                </Button>
            {/snippet}
        </SettingLayout>
        <SettingLayout
            variant="action"
            title={language.saveBackupForUpstream}
            description={language.help.migrationUpstreamExportDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={downloadUpstreamLocal}>
                    <DownloadIcon />
                    {language.migrationCompatBackupExportButton}
                </Button>
            {/snippet}
        </SettingLayout>
        <SettingLayout
            variant="action"
            title={language.migrationLoadUpstreamBackup}
            description={language.help.migrationUpstreamRestoreDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={LoadLocalBackup} data-file-picker>
                    <UploadIcon />
                    {language.migrationCompatBackupImportButton}
                </Button>
            {/snippet}
        </SettingLayout>
        <SettingLayout
            variant="action"
            title={language.exportAsDataset}
            description={language.help.migrationDatasetExportDesc}
        >
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={exportAsDataset}>
                    <DownloadIcon />
                    {language.migrationDatasetExportButton}
                </Button>
            {/snippet}
        </SettingLayout>
    </div>
</SettingLayout>

<BackupNoteEditor
    bind:open={noteEditorOpen}
    value={noteEditorTarget?.kind === 'manual' ? noteEditorTarget.note : ''}
    title={noteEditorTarget?.kind === 'automatic' ? language.backupSnapshotPromote : language.backupNoteEdit}
    description={noteEditorTarget?.kind === 'automatic'
        ? language.backupSnapshotPromoteDescription
        : language.backupNoteDescription}
    allowEmpty={noteEditorTarget?.kind !== 'automatic'}
    onSave={saveSnapshotNote}
/>

<BackupNoteEditor
    bind:open={createNoteEditorOpen}
    value=""
    title={createNoteTarget === 'snapshot' ? language.manualSnapshotCreate : language.backupServerCreate}
    description={language.backupCreateNoteDescription}
    onSave={createBackupWithNote}
/>

<Dialog bind:open={pathDialogOpen} size="lg">
    {#snippet title()}{language.backupServerPathDialog}{/snippet}
    <p class="text-subtext text-sm leading-relaxed mb-3">{language.backupServerPathDialogDesc}</p>
    <Input bind:value={pathDraft} placeholder="/absolute/path/to/backups" aria-label={language.backupServerPath} />
    {#if pathDialogError}
        <Alert variant="destructive" className="mt-3">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {pathDialogError}
        </Alert>
    {/if}
    {#snippet footer()}
        <div class="flex justify-end gap-2">
            <Button variant="outline" onclick={() => (pathDialogOpen = false)} disabled={pathDialogBusy}>
                {language.cancel}
            </Button>
            <Button variant="primary" onclick={submitPathChange} disabled={pathDialogBusy}>
                {language.confirm}
            </Button>
        </div>
    {/snippet}
</Dialog>

<Dialog bind:open={limitsDialogOpen} size="lg">
    {#snippet title()}{language.backupSnapshotLimitsDialog}{/snippet}
    <p class="text-subtext text-sm leading-relaxed mb-3">{language.backupSnapshotLimitsDialogDesc}</p>
    {#if limits}
        <div class="flex flex-col gap-3">
            <label class="flex flex-col gap-1">
                <span class="text-subtext text-sm">{language.backupSnapshotLimitsCount}</span>
                <Input
                    type="number"
                    bind:value={limitsDraftCount}
                    min={limits.bounds.minCount}
                    max={limits.bounds.maxCount}
                    step={1}
                />
                <span class="text-subtext text-xs opacity-70">
                    {language.backupSnapshotLimitsCountRange(limits.bounds.minCount, limits.bounds.maxCount)}
                </span>
            </label>
            <label class="flex flex-col gap-1">
                <span class="text-subtext text-sm">{language.backupSnapshotLimitsBytes}</span>
                <Input
                    type="number"
                    bind:value={limitsDraftMB}
                    min={Math.round(limits.bounds.minBytes / 1024 / 1024)}
                    max={Math.round(limits.bounds.maxBytes / 1024 / 1024)}
                    step={10}
                />
                <span class="text-subtext text-xs opacity-70">
                    {language.backupSnapshotLimitsBytesRange(
                        Math.round(limits.bounds.minBytes / 1024 / 1024),
                        Math.round(limits.bounds.maxBytes / 1024 / 1024),
                    )}
                </span>
            </label>
        </div>
    {/if}
    {#if limitsDialogError}
        <Alert variant="destructive" className="mt-3">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {limitsDialogError}
        </Alert>
    {/if}
    {#snippet footer()}
        <div class="flex justify-end gap-2">
            <Button variant="outline" onclick={() => (limitsDialogOpen = false)} disabled={limitsDialogBusy}>
                {language.cancel}
            </Button>
            <Button variant="primary" onclick={submitLimits} disabled={limitsDialogBusy}>
                {language.confirm}
            </Button>
        </div>
    {/snippet}
</Dialog>
