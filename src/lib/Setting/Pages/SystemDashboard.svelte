<script lang="ts">
    import { formatBytes } from 'src/ts/util/bytes'
    import { onDestroy } from 'svelte'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Badge from '../../UI/components/Badge.svelte'
    import Alert from '../../UI/components/Alert.svelte'
    import Accordion from '../../UI/components/Accordion.svelte'
    import ProgressDialog from '../../UI/components/ProgressDialog.svelte'
    import Switch from '../../UI/components/Switch.svelte'
    import Tooltip from '../../UI/components/Tooltip.svelte'
    import { HardDriveIcon, UsersIcon, SparklesIcon, TriangleAlertIcon, InfoIcon, BlocksIcon } from '@lucide/svelte'
    import { alertConfirm, alertMd, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import { forageStorage } from 'src/ts/globalApi.svelte'
    import { getSyncClientId } from 'src/ts/storage/nodeStorage'
    import { uiState } from 'src/ts/stores.svelte'
    import { getDatabase } from 'src/ts/storage/database.svelte'
    import { collectChatValues } from 'src/ts/storage/chatProjections'
    import { prepareUnusedHypaCleanup } from 'src/ts/process/memory/hypamemory'
    import { changeChar } from 'src/ts/characters'
    import { language } from 'src/lang'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import OrphanAssetCleanupCard from './OrphanAssetCleanupCard.svelte'
    import type { OrphanAssetStats } from 'src/ts/storage/orphanAssets'
    import { apiErrorCodes } from 'src/ts/network/apiError'

    interface PrefixInfo {
        totalSize: number
        count: number
    }
    type StorageCategory =
        | 'mainData'
        | 'pluginData'
        | 'snapshots'
        | 'assets'
        | 'inlays'
        | 'hypaCache'
        | 'translationCache'
        | 'drive'
        | 'logs'
        | 'journal'
        | 'other'
        | 'reclaimable'
        | 'fileBackups'
    interface Stats {
        files: { db: number; wal: number; shm: number }
        disk: { free: number | null; total: number | null }
        backupDisk?: { free: number | null; total: number | null; path?: string; sameAsSaveDir?: boolean }
        sqlite: {
            pageSize: number
            pageCount: number
            freelistCount: number
            reclaimable: number
            journalMode: string
            autoVacuum: number | string
        }
        chunks?: { orphanBytes: number }
        sideDatabases?: { bytes: number; reclaimable: number }
        prefixes: Record<string, PrefixInfo>
        kvRows: number
        kvTotalBytes: number
        storage?: Partial<Record<StorageCategory, number>>
        orphan: OrphanAssetStats
        etag: string | null
    }
    interface CharBreakdown {
        chaId: string
        name: string
        image: string
        trashed: boolean
        cardBytes: number
        imgBytes: number
        chatBytes: number
        totalBytes: number
    }
    interface CharStats {
        characters: CharBreakdown[]
        orphan: { count: number; totalSize: number }
    }
    interface ModuleBreakdown {
        id: string
        name: string
        bodyBytes: number
        assetBytes: number
        totalBytes: number
    }
    interface ModuleStats {
        modules: ModuleBreakdown[]
    }

    let stats = $state<Stats | null>(null)
    let loading = $state(false)
    let loadError = $state<string | null>(null)
    let statsRequest: AbortController | undefined
    const pendingLabel = $derived(loading ? language.loading : '—')

    let characters = $state<CharStats | null>(null)
    let charLoading = $state(false)
    let charError = $state<string | null>(null)
    let charElapsed = $state<number | null>(null)
    let charShown = $state(50)

    let modules = $state<ModuleStats | null>(null)
    let modLoading = $state(false)
    let modError = $state<string | null>(null)
    let modElapsed = $state<number | null>(null)
    let modShown = $state(50)

    let optimizeOpen = $state(false)
    let optimizeMessage = $state('')

    let walCleanupOpen = $state(false)
    let hypaCleanupMessage = $state('')

    let showFullDisk = $state(false)

    const PAGE_SIZE = 50

    async function loadStats() {
        statsRequest?.abort()
        const request = (statsRequest = new AbortController())
        loading = true
        loadError = null
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch('/api/database/stats', {
                headers: { 'risu-auth': auth },
                signal: request.signal,
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const data: Stats = await res.json()
            if (!request.signal.aborted) stats = data
        } catch (err) {
            if (!request.signal.aborted) loadError = err instanceof Error ? err.message : String(err)
        } finally {
            if (statsRequest === request) loading = false
        }
    }

    onDestroy(() => statsRequest?.abort())

    async function loadCharacters() {
        charLoading = true
        charError = null
        const t0 = Date.now()
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch('/api/database/stats/characters', { headers: { 'risu-auth': auth } })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            characters = await res.json()
            charElapsed = Date.now() - t0
            charShown = PAGE_SIZE
        } catch (err) {
            charError = err instanceof Error ? err.message : String(err)
        } finally {
            charLoading = false
        }
    }

    async function loadModules() {
        modLoading = true
        modError = null
        const t0 = Date.now()
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch('/api/database/stats/modules', { headers: { 'risu-auth': auth } })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            modules = await res.json()
            modElapsed = Date.now() - t0
            modShown = PAGE_SIZE
        } catch (err) {
            modError = err instanceof Error ? err.message : String(err)
        } finally {
            modLoading = false
        }
    }

    async function runWalCleanup() {
        const ok = await alertConfirm(language.storageWalCleanupConfirm(stats.files.wal))
        if (!ok) return
        walCleanupOpen = true
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch('/api/database/wal-checkpoint', {
                method: 'POST',
                headers: { 'risu-auth': auth, 'x-sync-client-id': getSyncClientId() },
            })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) {
                notifyError(language.storageWalCleanupFailed + ': ' + (json?.error || `HTTP ${res.status}`))
                return
            }
            const reclaimed = json.reclaimed ?? 0
            if (reclaimed > 0) {
                notifySuccess(language.storageWalCleanupDone(reclaimed, json.elapsedMs ?? 0))
            } else {
                notifySuccess(language.storageWalCleanupNoop)
            }
            await loadStats()
        } catch (err) {
            notifyError(language.storageWalCleanupFailed + ': ' + (err instanceof Error ? err.message : String(err)))
        } finally {
            walCleanupOpen = false
        }
    }

    async function runHypaCleanup() {
        hypaCleanupMessage = language.storageHypaScanning
        try {
            const summaries = await collectChatValues(getDatabase().characters, 'hypaSummaries')
            const plan = await prepareUnusedHypaCleanup(summaries)
            hypaCleanupMessage = ''
            if (!plan) return notifySuccess(language.storageHypaCleanupNoop)
            if (!(await alertConfirm(language.storageHypaCleanupConfirm(plan.count, plan.bytes)))) return
            hypaCleanupMessage = language.storageHypaDeleting
            await plan.remove()
            notifySuccess(language.storageHypaCleanupDone(plan.count, plan.bytes))
            await loadStats()
        } catch (err) {
            notifyError(language.storageHypaCleanupFailed + ': ' + (err instanceof Error ? err.message : String(err)))
        } finally {
            hypaCleanupMessage = ''
        }
    }

    async function runOptimize() {
        const ok = await alertConfirm(language.storageOptimizeConfirm)
        if (!ok) return
        optimizeMessage = language.storageOptimizing
        optimizeOpen = true
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch('/api/database/optimize', {
                method: 'POST',
                headers: { 'risu-auth': auth, 'x-sync-client-id': getSyncClientId() },
            })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) {
                if (
                    json?.code === apiErrorCodes.INSUFFICIENT_STORAGE &&
                    json.details?.required &&
                    json.details.free != null
                ) {
                    notifyError(language.storageOptimizeNeedsSpace(json.details.required, json.details.free))
                } else {
                    notifyError(language.storageOptimizeFailed + ': ' + (json?.error || `HTTP ${res.status}`))
                }
                return
            }
            notifySuccess(language.storageOptimizeDone(json.reclaimed ?? 0, json.elapsedMs ?? 0))
            await loadStats()
        } catch (err) {
            notifyError(language.storageOptimizeFailed + ': ' + (err instanceof Error ? err.message : String(err)))
        } finally {
            optimizeOpen = false
        }
    }

    async function refreshAfterOrphanCleanup() {
        characters = null
        await loadStats()
    }

    interface DiskRow {
        id: StorageCategory
        includes?: StorageCategory[]
        label: string
        desc: string
        size: number
        color: string
    }

    const diskRows = $derived.by<DiskRow[]>(() => {
        const storage = stats?.storage
        if (!storage) return []
        const rows: Omit<DiskRow, 'size'>[] = [
            {
                id: 'mainData',
                label: language.storageRowMainData,
                desc: language.help.storageRowMainDataDesc,
                color: 'bg-palette-5',
            },
            {
                id: 'pluginData',
                label: language.storageRowPluginData,
                desc: language.help.storageRowPluginDataDesc,
                color: 'bg-palette-4',
            },
            {
                id: 'assets',
                label: language.storageRowKvAssets,
                desc: language.help.storageRowKvAssetsDesc,
                color: 'bg-palette-2',
            },
            {
                id: 'inlays',
                label: language.storageRowKvInlay,
                desc: language.help.storageRowKvInlayDesc,
                color: 'bg-palette-1',
            },
            {
                id: 'drive',
                label: language.storageRowDrive,
                desc: language.help.storageRowDriveDesc,
                color: 'bg-palette-6',
            },
            {
                id: 'logs',
                label: language.storageRowLogs,
                desc: language.help.storageRowLogsDesc,
                color: 'bg-palette-7',
            },
            {
                id: 'other',
                includes: ['journal', 'snapshots', 'hypaCache', 'translationCache'],
                label: language.storageRowKvUncategorized,
                desc: language.help.storageRowKvUncategorizedDesc,
                color: 'bg-palette-8',
            },
            {
                id: 'reclaimable',
                label: language.storageRowReclaimablePages,
                desc: language.help.storageRowReclaimablePagesDesc,
                color: 'bg-palette-3',
            },
            {
                id: 'fileBackups',
                label: language.storageRowFileBackups,
                desc: language.help.storageRowFileBackupsDesc,
                color: 'bg-palette-9',
            },
        ]
        return rows
            .map(row => ({
                ...row,
                size: [row.id, ...(row.includes ?? [])].reduce((sum, id) => sum + (storage[id] ?? 0), 0),
            }))
            .filter(row => row.size > 0)
    })

    const risuFootprint = $derived(diskRows.reduce((sum, row) => sum + row.size, 0))

    const diskTotal = $derived(stats?.disk.total ?? null)
    const diskFree = $derived(stats?.disk.free ?? null)
    const diskUsed = $derived(diskTotal != null && diskFree != null ? diskTotal - diskFree : null)
    const otherUsed = $derived(diskUsed != null ? Math.max(0, diskUsed - risuFootprint) : null)
    const diskUsedPct = $derived(
        diskTotal != null && diskUsed != null && diskTotal > 0 ? (diskUsed / diskTotal) * 100 : null,
    )
    const diskUsageLevel = $derived<'none' | 'warn' | 'crit'>(
        diskUsedPct == null ? 'none' : diskUsedPct >= 95 ? 'crit' : diskUsedPct >= 90 ? 'warn' : 'none',
    )

    const barDenominator = $derived(
        showFullDisk ? (diskTotal ?? Math.max(1, risuFootprint)) : Math.max(1, risuFootprint),
    )

    function slicePct(size: number): number {
        if (size <= 0 || barDenominator <= 0) return 0
        return (size / barDenominator) * 100
    }

    function pctOf(part: number, whole: number): number {
        if (whole <= 0) return 0
        return Math.max(0, Math.min(100, (part / whole) * 100))
    }

    function jumpToCharacter(c: CharBreakdown) {
        if (c.trashed) return
        if (changeChar(c.chaId)) uiState.settingsOpen = false
    }

    const charSlice = $derived(characters?.characters.slice(0, charShown) ?? [])
    const charRemaining = $derived((characters?.characters.length ?? 0) - charShown)
    const modSlice = $derived(modules?.modules.slice(0, modShown) ?? [])
    const modRemaining = $derived((modules?.modules.length ?? 0) - modShown)

    const databaseBytes = $derived(stats ? stats.files.db + (stats.sideDatabases?.bytes ?? 0) : 0)
    const totalReclaimable = $derived(
        stats
            ? stats.sqlite.reclaimable + (stats.chunks?.orphanBytes ?? 0) + (stats.sideDatabases?.reclaimable ?? 0)
            : 0,
    )
    const overheadUsed = $derived(Math.max(0, databaseBytes - totalReclaimable))

    function openRowDetails(label: string, desc: string, size: number) {
        alertMd(`### ${label}\n\n${formatBytes(size)}\n\n${desc}`)
    }

    $effect(() => {
        loadStats()
    })
</script>

<div class="mt-2">
    {#if loadError}
        <Alert variant="destructive" className="mb-4">
            {#snippet icon()}<TriangleAlertIcon />{/snippet}
            {language.storageFailedLoad}: {loadError}
        </Alert>
    {/if}

    <SettingLayout variant="panel">
        <div class="flex items-baseline justify-between gap-2 mb-3 flex-wrap">
            <div class="flex items-center gap-2 text-maintext">
                <HardDriveIcon size={16} />
                <span class="font-medium">{language.storageDiskUsage}</span>
            </div>
            <span class="text-subtext text-sm tabular-nums">
                {#if !stats}
                    {pendingLabel}
                {:else if !showFullDisk}
                    {language.storageDiskRisuTotal(risuFootprint)}
                {:else if diskTotal != null && diskUsed != null}
                    {language.storageDiskHeader(diskUsed, diskTotal)}
                {:else}
                    {language.storageDiskHeaderUnknown}
                {/if}
            </span>
        </div>

        {#if diskUsageLevel === 'crit' && diskUsedPct != null}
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

        <div class="flex h-7 bg-lightbg border border-darkborderc rounded-md overflow-hidden mb-3">
            {#each diskRows as row (row.id)}
                <Tooltip>
                    {#snippet trigger(props)}
                        <div
                            {...props}
                            class={row.color + ' cursor-help'}
                            style:width={slicePct(row.size).toFixed(3) + '%'}
                        ></div>
                    {/snippet}
                    <div class="font-medium">{row.label}</div>
                    <div class="text-subtext tabular-nums">{formatBytes(row.size)}</div>
                </Tooltip>
            {/each}
            {#if showFullDisk && otherUsed != null && otherUsed > 0}
                <Tooltip>
                    {#snippet trigger(props)}
                        <div
                            {...props}
                            class="bg-subtext/40 cursor-help"
                            style:width={slicePct(otherUsed).toFixed(3) + '%'}
                        ></div>
                    {/snippet}
                    <div class="font-medium">{language.storageDiskOther}</div>
                    <div class="text-subtext tabular-nums">{formatBytes(otherUsed)}</div>
                </Tooltip>
            {/if}
        </div>

        <div class="flex flex-col">
            {#each diskRows as row (row.id)}
                <div class="flex items-center gap-2 py-1.5 border-b border-darkborderc/30 last:border-b-0">
                    <span class={'inline-block size-3 rounded-sm shrink-0 ' + row.color}></span>
                    <span class="text-maintext text-sm flex-1 min-w-0 truncate">{row.label}</span>
                    <Tooltip className="max-w-70">
                        {#snippet trigger(props)}
                            <button
                                {...props}
                                type="button"
                                class="text-subtext risu-interactive-accent cursor-pointer shrink-0 leading-none"
                                aria-label={row.label}
                                onclick={() => openRowDetails(row.label, row.desc, row.size)}
                            >
                                <InfoIcon size={12} />
                            </button>
                        {/snippet}
                        {row.desc}
                    </Tooltip>
                    <span class="text-maintext text-sm tabular-nums shrink-0 w-20 text-right">
                        {formatBytes(row.size)}
                    </span>
                </div>
            {/each}
            {#if showFullDisk && otherUsed != null && otherUsed > 0}
                <div class="flex items-center gap-2 py-1.5 border-b border-darkborderc/30 last:border-b-0">
                    <span class="inline-block size-3 rounded-sm shrink-0 bg-subtext/40"></span>
                    <span class="text-maintext text-sm flex-1 min-w-0 truncate">{language.storageDiskOther}</span>
                    <Tooltip className="max-w-70">
                        {#snippet trigger(props)}
                            <button
                                {...props}
                                type="button"
                                class="text-subtext risu-interactive-accent cursor-pointer shrink-0 leading-none"
                                aria-label={language.storageDiskOther}
                                onclick={() =>
                                    openRowDetails(
                                        language.storageDiskOther,
                                        language.help.storageDiskOtherDesc,
                                        otherUsed ?? 0,
                                    )}
                            >
                                <InfoIcon size={12} />
                            </button>
                        {/snippet}
                        {language.help.storageDiskOtherDesc}
                    </Tooltip>
                    <span class="text-maintext text-sm tabular-nums shrink-0 w-20 text-right">
                        {formatBytes(otherUsed)}
                    </span>
                </div>
            {/if}
            {#if showFullDisk && diskFree != null}
                <div class="flex items-center gap-2 py-1.5 border-b border-darkborderc/30 last:border-b-0">
                    <span class="inline-block size-3 rounded-sm shrink-0 border border-darkborderc bg-lightbg"></span>
                    <span class="text-maintext text-sm flex-1 min-w-0 truncate">{language.storageDiskFree}</span>
                    <span class="size-3.5 shrink-0"></span>
                    <span class="text-maintext text-sm tabular-nums shrink-0 w-20 text-right">
                        {formatBytes(diskFree)}
                    </span>
                </div>
            {/if}
        </div>

        <div class="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-darkborderc/50">
            <label class="flex items-center gap-2 cursor-pointer select-none">
                <Switch bind:checked={showFullDisk} />
                <span class="text-maintext text-sm">{language.storageInternalOnly}</span>
            </label>
            <span class="text-subtext text-xs hidden sm:inline">{language.help.storageInternalOnlyHint}</span>
        </div>
    </SettingLayout>

    <SettingLayout variant="panel">
        <div class="flex items-baseline justify-between gap-2 mb-3 flex-wrap">
            <div class="flex items-center gap-2 text-maintext">
                <SparklesIcon size={16} />
                <span class="font-medium">{language.storageCleanup}</span>
            </div>
            <span class="text-subtext text-sm tabular-nums">
                {#if stats}
                    {language.storageOptimizeHeader(databaseBytes, totalReclaimable)}
                {:else}
                    {pendingLabel}
                {/if}
            </span>
        </div>

        {#if stats}
            <div class="flex h-7 bg-lightbg border border-darkborderc rounded-md overflow-hidden mb-3">
                <Tooltip>
                    {#snippet trigger(props)}
                        <div
                            {...props}
                            class="bg-primary cursor-help"
                            style:width={pctOf(overheadUsed, databaseBytes).toFixed(3) + '%'}
                        ></div>
                    {/snippet}
                    <div class="font-medium">{language.storageOptimizeBarUsed}</div>
                    <div class="text-subtext tabular-nums">{formatBytes(overheadUsed)}</div>
                </Tooltip>
                <Tooltip>
                    {#snippet trigger(props)}
                        <div
                            {...props}
                            class="bg-warning cursor-help"
                            style:width={pctOf(totalReclaimable, databaseBytes).toFixed(3) + '%'}
                        ></div>
                    {/snippet}
                    <div class="font-medium">{language.storageOptimizeBarReclaimable}</div>
                    <div class="text-subtext tabular-nums">{formatBytes(totalReclaimable)}</div>
                </Tooltip>
            </div>
            <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-subtext text-xs mb-3 tabular-nums">
                <span>
                    <span class="inline-block size-2 bg-primary rounded-sm align-middle mr-1"
                    ></span>{language.storageOptimizeBarUsed}
                    {formatBytes(overheadUsed)}
                </span>
                <span>
                    <span class="inline-block size-2 bg-warning rounded-sm align-middle mr-1"
                    ></span>{language.storageOptimizeBarReclaimable}
                    {formatBytes(totalReclaimable)}
                </span>
            </div>
        {/if}

        <p class="text-subtext text-sm leading-relaxed mb-2">{language.help.storageOptimizeWhat}</p>
        <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.storageWalCleanupWhat}</p>
        <div class="flex justify-end gap-2">
            <Button variant="outline" onclick={runWalCleanup} disabled={walCleanupOpen || loading || !stats}>
                <HardDriveIcon />
                {language.storageWalCleanup_btn}
            </Button>
            <Button variant="primary" onclick={runOptimize} disabled={loading || totalReclaimable < 50 * 1024 * 1024}>
                <SparklesIcon />
                {language.storageOptimize}
            </Button>
        </div>
    </SettingLayout>

    {#if stats}
        <OrphanAssetCleanupCard orphan={stats.orphan} onPurged={refreshAfterOrphanCleanup} />
    {:else}
        <SettingLayout variant="panel">
            <div class="font-medium text-maintext mb-3">{language.storageOrphan}</div>
            <p class="text-subtext text-sm">{pendingLabel}</p>
        </SettingLayout>
    {/if}

    <SettingLayout variant="panel">
        <div class="flex items-baseline justify-between gap-2 mb-3 flex-wrap">
            <div class="flex items-center gap-2 text-maintext">
                <SparklesIcon size={16} />
                <span class="font-medium">{language.storageHypaCleanup}</span>
            </div>
            <span class="text-subtext text-sm tabular-nums">
                {#if stats}
                    {language.storageHypaCleanupHeader(
                        stats.prefixes['cache/hypa-vector/']?.totalSize ?? 0,
                        stats.prefixes['cache/hypa-vector/']?.count ?? 0,
                    )}
                {:else}
                    {pendingLabel}
                {/if}
            </span>
        </div>
        <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.storageHypaCleanupWhat}</p>
        <div class="flex justify-end">
            <Button
                variant="outline"
                onclick={runHypaCleanup}
                disabled={!!hypaCleanupMessage || loading || (stats?.prefixes['cache/hypa-vector/']?.count ?? 0) === 0}
            >
                <SparklesIcon />
                {language.storageHypaCleanup_btn}
            </Button>
        </div>
    </SettingLayout>

    <SettingLayout variant="panel">
        <div class="flex items-center justify-between gap-2 mb-3">
            <div class="flex items-center gap-2 text-maintext">
                <UsersIcon size={16} />
                <span class="font-medium">{language.storageCharacters}</span>
            </div>
            <Button variant="outline" size="sm" onclick={loadCharacters} disabled={charLoading}>
                {charLoading ? language.storageCharactersMeasuring : language.storageCharactersMeasure}
            </Button>
        </div>
        {#if !characters && !charError && !charLoading}
            <div class="text-subtext text-sm">{language.help.storageCharactersDesc}</div>
        {/if}
        {#if charError}
            <Alert variant="destructive">
                {#snippet icon()}<TriangleAlertIcon />{/snippet}
                {charError}
            </Alert>
        {/if}
        {#if characters}
            <div class="text-subtext text-xs mb-3 flex items-baseline justify-between gap-2 flex-wrap">
                <span>{language.storageCharactersDone(charElapsed ?? 0, characters.characters.length)}</span>
                {#if characters.characters.length > 0}
                    <span class="tabular-nums">
                        {language.storageShowingOf(
                            Math.min(charShown, characters.characters.length),
                            characters.characters.length,
                        )}
                    </span>
                {/if}
            </div>
            {#if characters.characters.length === 0}
                <EmptyState title={language.storageCharactersEmpty} description="" layout="section" density="compact" />
            {:else}
                <div class="flex flex-col gap-2 mb-3">
                    {#each charSlice as c (c.chaId || c.name)}
                        <button
                            type="button"
                            disabled={c.trashed}
                            onclick={() => jumpToCharacter(c)}
                            aria-label={c.trashed ? undefined : language.storageCharactersGoTo}
                            class="block w-full text-left border border-darkborderc/50 rounded-md p-2 transition-colors enabled:cursor-pointer enabled:hover:border-lightborderc enabled:hover:bg-selected/10 disabled:cursor-default"
                        >
                            <div class="flex items-baseline justify-between gap-2 mb-1">
                                <div class="flex items-center gap-2 min-w-0">
                                    {#if c.trashed}
                                        <Badge variant="secondary">{language.storageCharactersTrashed}</Badge>
                                    {/if}
                                    <span class="text-maintext text-sm truncate">{c.name || '(unnamed)'}</span>
                                </div>
                                <span class="text-maintext text-sm tabular-nums shrink-0">
                                    {formatBytes(c.totalBytes)}
                                </span>
                            </div>
                            <div class="flex h-1.5 bg-lightbg border border-darkborderc rounded-md overflow-hidden">
                                <div
                                    class="bg-palette-1"
                                    style:width={pctOf(c.cardBytes, c.totalBytes).toFixed(2) + '%'}
                                ></div>
                                <div
                                    class="bg-palette-2"
                                    style:width={pctOf(c.imgBytes, c.totalBytes).toFixed(2) + '%'}
                                ></div>
                                <div
                                    class="bg-palette-5"
                                    style:width={pctOf(c.chatBytes, c.totalBytes).toFixed(2) + '%'}
                                ></div>
                            </div>
                            <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-subtext text-xs mt-1 tabular-nums">
                                <span>
                                    <span class="inline-block size-2 bg-palette-1 rounded-sm align-middle mr-1"
                                    ></span>{language.storageCharactersCard}
                                    {formatBytes(c.cardBytes)}
                                </span>
                                <span>
                                    <span class="inline-block size-2 bg-palette-2 rounded-sm align-middle mr-1"
                                    ></span>{language.storageCharactersImage}
                                    {formatBytes(c.imgBytes)}
                                </span>
                                <span>
                                    <span class="inline-block size-2 bg-palette-5 rounded-sm align-middle mr-1"
                                    ></span>{language.storageCharactersChat}
                                    {formatBytes(c.chatBytes)}
                                </span>
                            </div>
                        </button>
                    {/each}
                </div>
                {#if charRemaining > 0}
                    <div class="flex justify-center mb-3">
                        <Button variant="outline" size="sm" onclick={() => (charShown += PAGE_SIZE)}>
                            {language.storageLoadMore(charRemaining)}
                        </Button>
                    </div>
                {/if}
            {/if}
            {#if characters.orphan.count > 0}
                <Alert variant="warning">
                    {#snippet icon()}<TriangleAlertIcon />{/snippet}
                    {language.storageCharactersOrphan(characters.orphan.count, characters.orphan.totalSize)}
                </Alert>
            {/if}
        {/if}
    </SettingLayout>

    <SettingLayout variant="panel">
        <div class="flex items-center justify-between gap-2 mb-3">
            <div class="flex items-center gap-2 text-maintext">
                <BlocksIcon size={16} />
                <span class="font-medium">{language.storageModules}</span>
            </div>
            <Button variant="outline" size="sm" onclick={loadModules} disabled={modLoading}>
                {modLoading ? language.storageModulesMeasuring : language.storageModulesMeasure}
            </Button>
        </div>
        {#if !modules && !modError && !modLoading}
            <div class="text-subtext text-sm">{language.help.storageModulesDesc}</div>
        {/if}
        {#if modError}
            <Alert variant="destructive">
                {#snippet icon()}<TriangleAlertIcon />{/snippet}
                {modError}
            </Alert>
        {/if}
        {#if modules}
            <div class="text-subtext text-xs mb-3 flex items-baseline justify-between gap-2 flex-wrap">
                <span>{language.storageModulesDone(modElapsed ?? 0, modules.modules.length)}</span>
                {#if modules.modules.length > 0}
                    <span class="tabular-nums">
                        {language.storageShowingOf(Math.min(modShown, modules.modules.length), modules.modules.length)}
                    </span>
                {/if}
            </div>
            {#if modules.modules.length === 0}
                <EmptyState title={language.storageModulesEmpty} description="" layout="section" density="compact" />
            {:else}
                <div class="flex flex-col gap-2 mb-3">
                    {#each modSlice as m (m.id || m.name)}
                        <div class="border border-darkborderc/50 rounded-md p-2">
                            <div class="flex items-baseline justify-between gap-2 mb-1">
                                <span class="text-maintext text-sm truncate min-w-0">{m.name || '(unnamed)'}</span>
                                <span class="text-maintext text-sm tabular-nums shrink-0">
                                    {formatBytes(m.totalBytes)}
                                </span>
                            </div>
                            <div class="flex h-1.5 bg-lightbg border border-darkborderc rounded-md overflow-hidden">
                                <div
                                    class="bg-palette-7"
                                    style:width={pctOf(m.bodyBytes, m.totalBytes).toFixed(2) + '%'}
                                ></div>
                                <div
                                    class="bg-palette-2"
                                    style:width={pctOf(m.assetBytes, m.totalBytes).toFixed(2) + '%'}
                                ></div>
                            </div>
                            <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-subtext text-xs mt-1 tabular-nums">
                                <span>
                                    <span class="inline-block size-2 bg-palette-7 rounded-sm align-middle mr-1"
                                    ></span>{language.storageModulesBody}
                                    {formatBytes(m.bodyBytes)}
                                </span>
                                <span>
                                    <span class="inline-block size-2 bg-palette-2 rounded-sm align-middle mr-1"
                                    ></span>{language.storageModulesAssets}
                                    {formatBytes(m.assetBytes)}
                                </span>
                            </div>
                        </div>
                    {/each}
                </div>
                {#if modRemaining > 0}
                    <div class="flex justify-center">
                        <Button variant="outline" size="sm" onclick={() => (modShown += PAGE_SIZE)}>
                            {language.storageLoadMore(modRemaining)}
                        </Button>
                    </div>
                {/if}
            {/if}
        {/if}
    </SettingLayout>

    {#if stats}
        <Accordion name={language.storageDebug} variant="card">
            <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-subtext text-sm font-mono">
                <div>journal_mode</div>
                <div class="text-maintext">{stats.sqlite.journalMode}</div>
                <div>page_size</div>
                <div class="text-maintext tabular-nums">{stats.sqlite.pageSize}</div>
                <div>page_count</div>
                <div class="text-maintext tabular-nums">{stats.sqlite.pageCount.toLocaleString()}</div>
                <div>freelist_count</div>
                <div class="text-maintext tabular-nums">{stats.sqlite.freelistCount.toLocaleString()}</div>
                <div>auto_vacuum</div>
                <div class="text-maintext">{stats.sqlite.autoVacuum}</div>
                <div>kv rows</div>
                <div class="text-maintext tabular-nums">{stats.kvRows.toLocaleString()}</div>
                <div>kv total bytes</div>
                <div class="text-maintext tabular-nums">{formatBytes(stats.kvTotalBytes)}</div>
                <div>etag</div>
                <div class="text-maintext truncate">{stats.etag ?? '—'}</div>
            </div>
        </Accordion>
    {/if}
</div>

<ProgressDialog open={optimizeOpen} title={language.storageOptimize} message={optimizeMessage} />
<ProgressDialog open={walCleanupOpen} title={language.storageWalCleanup_btn} message={language.storageWalCleanuping} />
<ProgressDialog open={!!hypaCleanupMessage} title={language.storageHypaCleanup} message={hypaCleanupMessage} />
