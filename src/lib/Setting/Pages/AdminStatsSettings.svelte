<script lang="ts">
    import EmptyState from "src/lib/UI/components/EmptyState.svelte";
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Input from '../../UI/components/Input.svelte'
    import Badge from '../../UI/components/Badge.svelte'
    import Switch from '../../UI/components/Switch.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import Tooltip from '../../UI/components/Tooltip.svelte'
    import { getSyncClientId } from 'src/ts/storage/nodeStorage'
    import RequestLogsPanel from './RequestLogsPanel.svelte'
    import NumberInput from '../../UI/components/NumberInput.svelte'
    import UsagePanel from './UsagePanel.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import { settingsMenu } from 'src/ts/stores.svelte'
    import { Collapsible } from 'bits-ui'
    import {
        CopyIcon,
        Trash2Icon,
        ChevronDownIcon,
        CircleXIcon,
        TriangleAlertIcon,
        InfoIcon,
        MonitorIcon,
        SmartphoneIcon,
        ServerIcon,
        ScrollTextIcon,
    } from '@lucide/svelte'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import { forageStorage, getServerFetchLogs, setServerFetchLogLimit, type RequestLogStorage } from 'src/ts/globalApi.svelte'
    import { language, getCurrentLocale } from 'src/lang'
    import { writeSystemClipboard } from 'src/ts/clipboard/keiClipboard.svelte'

    type LogLevel = 'error' | 'warning' | 'info'
    type LogOrigin = 'client' | 'server'

    interface LogEntry {
        id: number
        timestamp: number
        level: LogLevel
        origin: LogOrigin
        message: string
        description?: string
        source?: string
        count: number
        platform?: string
        clientId?: string
        userAgent?: string
    }

    const LIST_LIMIT = 100
    let requestLogsRevision = $state(0)
    const MB = 1024 * 1024
    let requestStorage = $state<RequestLogStorage | null>(null)
    let requestLimitMB = $state<number | undefined>()
    let requestLimitSaving = $state(false)
    let requestStorageError = $state<string | null>(null)

    function applyRequestStorage(storage: RequestLogStorage | null) {
        requestStorage = storage
        requestLimitMB = storage ? storage.maxBytes / MB : undefined
    }

    async function loadRequestStorage() {
        requestStorageError = null
        try {
            applyRequestStorage((await getServerFetchLogs({ limit: 1 })).storage)
        } catch (err) {
            requestStorageError = err instanceof Error ? err.message : String(err)
        }
    }

    async function saveRequestLimit(value: number | undefined) {
        if (value === undefined || !requestStorage) return
        const previousLimit = requestStorage.maxBytes / MB
        requestLimitSaving = true
        try {
            applyRequestStorage(await setServerFetchLogLimit(Math.round(value * MB)))
            requestLogsRevision += 1
        } catch (err) {
            requestLimitMB = previousLimit
            notifyError(language.backupSnapshotLimitsFailed, {
                description: err instanceof Error ? err.message : String(err),
                source: 'request-logs-page',
            })
        } finally {
            requestLimitSaving = false
        }
    }

    let entries = $state<LogEntry[]>([])
    let totalCount = $state(0)
    let loading = $state(false)
    let loadingMore = $state(false)
    // Client-side filters can hide an entire page while the server still has more rows.
    let hasMore = $state(false)
    let loadError = $state<string | null>(null)

    // Console and error handlers capture these sources automatically.
    // The `server` source comes from explicit logger calls.
    const BACKGROUND_SOURCES = new Set(['console', 'uncaught', 'promise', 'express'])

    let levelFilter = $state<LogLevel | ''>('')
    let originFilter = $state<LogOrigin | ''>('')
    let sourceFilter = $state('')
    let deviceFilter = $state('')
    let explicitOnly = $state(true)
    let search = $state('')
    let filtersOpen = $state(false)

    let expanded = $state<Record<number, boolean>>({})
    const clearAllFilters = () => {
        levelFilter = ''; originFilter = ''; sourceFilter = ''; deviceFilter = ''
        explicitOnly = true
        search = ''
    }

    // Filtering before pagination keeps common filters from emptying entire pages.
    // Source and device choices come from loaded entries, and text search runs locally as you type.
    interface ServerFilter {
        excludeLevels: LogLevel[]
        excludeOrigins: LogOrigin[]
        excludeBackground: boolean
    }
    const serverFilter = $derived<ServerFilter>({
        excludeLevels: levelFilter ? (['error', 'warning', 'info'] as LogLevel[]).filter(level => level !== levelFilter) : [],
        excludeOrigins: originFilter ? (['client', 'server'] as LogOrigin[]).filter(origin => origin !== originFilter) : [],
        excludeBackground: explicitOnly,
    })

    // A filter change starts a new fetch generation so in-flight pages cannot mix results.
    let fetchGen = 0

    async function loadInitial() {
        // Read before the first await so Svelte tracks serverFilter in the calling effect.
        const filter = serverFilter
        const gen = ++fetchGen
        loading = true
        loadError = null
        try {
            const data = await fetchLogs({ limit: LIST_LIMIT, filter })
            if (gen !== fetchGen) return
            entries = data.rows
            totalCount = data.total
            hasMore = data.rows.length > 0 && data.rows.length < data.total
            expanded = {}
        } catch (err) {
            if (gen !== fetchGen) return
            loadError = err instanceof Error ? err.message : String(err)
        } finally {
            if (gen === fetchGen) loading = false
        }
    }

    async function loadMore() {
        if (loadingMore || !hasMore || entries.length === 0) return
        const filter = serverFilter
        const gen = fetchGen
        loadingMore = true
        try {
            // The server sorts by ID, which keeps entries with identical timestamps pageable.
            const oldestId = entries[entries.length - 1].id
            const data = await fetchLogs({ limit: LIST_LIMIT, beforeId: oldestId, filter })
            if (gen !== fetchGen) return
            const existing = new Set(entries.map(e => e.id))
            const fresh = data.rows.filter(r => !existing.has(r.id))
            entries = [...entries, ...fresh]
            totalCount = data.total
            hasMore = fresh.length > 0 && entries.length < data.total
        } catch (err) {
            if (gen !== fetchGen) return
            loadError = err instanceof Error ? err.message : String(err)
        } finally {
            loadingMore = false
        }
    }

    async function fetchLogs(opts: { limit?: number; beforeId?: number; filter?: ServerFilter } = {}) {
        const auth = await forageStorage.createAuth()
        const params = new URLSearchParams()
        if (opts.limit) params.set('limit', String(opts.limit))
        if (opts.beforeId) params.set('before_id', String(opts.beforeId))
        const f = opts.filter
        if (f) {
            if (f.excludeLevels.length) params.set('exclude_levels', f.excludeLevels.join(','))
            if (f.excludeOrigins.length) params.set('exclude_origins', f.excludeOrigins.join(','))
            if (f.excludeBackground) params.set('exclude_background', '1')
        }
        const res = await fetch(`/api/logs?${params.toString()}`, {
            headers: { 'risu-auth': auth },
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = await res.json()
        return { rows: (json.content ?? []) as LogEntry[], total: json.total ?? 0 }
    }

    async function handleClearAll() {
        const ok = await alertConfirm(language.systemLogsClearConfirm)
        if (!ok) return
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch('/api/logs', {
                method: 'DELETE',
                headers: { 'risu-auth': auth, 'x-sync-client-id': getSyncClientId() },
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            entries = []
            totalCount = 0
            hasMore = false
            expanded = {}
        } catch (err) {
            notifyError(language.systemLogsFailedLoad, {
                description: err instanceof Error ? err.message : String(err),
                source: 'logs-page',
            })
        }
    }

    async function deleteEntry(entry: LogEntry) {
        const ok = await alertConfirm(language.systemLogsDeleteConfirm)
        if (!ok) return
        try {
            const auth = await forageStorage.createAuth()
            const res = await fetch(`/api/logs/${entry.id}`, {
                method: 'DELETE',
                headers: { 'risu-auth': auth, 'x-sync-client-id': getSyncClientId() },
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            entries = entries.filter(e => e.id !== entry.id)
            totalCount = Math.max(0, totalCount - 1)
            const { [entry.id]: _, ...rest } = expanded
            expanded = rest
        } catch (err) {
            notifyError(language.systemLogsFailedLoad, {
                description: err instanceof Error ? err.message : String(err),
                source: 'logs-page',
            })
        }
    }

    function deviceKey(e: LogEntry): string {
        if (e.origin === 'server') return `server:${e.platform ?? 'server'}`
        return `${e.platform ?? 'unknown'}#${e.clientId ?? ''}`
    }

    function sourceKey(e: LogEntry): string {
        return e.source ?? '(none)'
    }

    const availableSources = $derived.by(() => {
        const seen: string[] = []
        const set = new Set<string>()
        for (const e of entries) {
            const k = sourceKey(e)
            if (!set.has(k)) { set.add(k); seen.push(k) }
        }
        return explicitOnly ? seen.filter(s => !BACKGROUND_SOURCES.has(s)) : seen
    })

    const availableDevices = $derived.by(() => {
        const seen: Array<{ key: string; entry: LogEntry }> = []
        const set = new Set<string>()
        for (const e of entries) {
            const k = deviceKey(e)
            if (!set.has(k)) { set.add(k); seen.push({ key: k, entry: e }) }
        }
        return seen
    })

    const filtered = $derived.by(() => {
        const needle = search.trim().toLowerCase()
        return entries.filter((e) => {
            if (levelFilter && e.level !== levelFilter) return false
            if (originFilter && e.origin !== originFilter) return false

            if (explicitOnly && e.source && BACKGROUND_SOURCES.has(e.source)) return false

            if (sourceFilter && sourceKey(e) !== sourceFilter) return false
            if (deviceFilter && deviceKey(e) !== deviceFilter) return false

            if (!needle) return true
            const hay = [
                e.message,
                e.description ?? '',
                e.source ?? '',
                e.platform ?? '',
                e.clientId ?? '',
                e.userAgent ?? '',
            ].join(' ').toLowerCase()
            return hay.includes(needle)
        })
    })
    const displayed = $derived(filtered)

    const activeFilterCount = $derived(
        Number(!!levelFilter) + Number(!!originFilter) + Number(!!sourceFilter) + Number(!!deviceFilter)
    )

    let cachedLocale: string | null = null
    let cachedRtf: Intl.RelativeTimeFormat | null = null
    function rtf(): Intl.RelativeTimeFormat {
        const locale = getCurrentLocale()
        if (cachedLocale !== locale || !cachedRtf) {
            cachedLocale = locale
            cachedRtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
        }
        return cachedRtf
    }

    function formatRelative(ts: number): string {
        const diff = Date.now() - ts
        const sign = diff > 0 ? -1 : 1
        const abs = Math.abs(diff)
        const f = rtf()
        if (abs < 60_000) return f.format(sign * Math.max(1, Math.floor(abs / 1000)), 'second')
        if (abs < 3_600_000) return f.format(sign * Math.floor(abs / 60_000), 'minute')
        if (abs < 86_400_000) return f.format(sign * Math.floor(abs / 3_600_000), 'hour')
        if (abs < 7 * 86_400_000) return f.format(sign * Math.floor(abs / 86_400_000), 'day')
        return new Date(ts).toLocaleDateString(getCurrentLocale())
    }

    function formatAbsolute(ts: number): string {
        const d = new Date(ts)
        const pad = (n: number) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    }

    function deviceKind(e: LogEntry): 'server' | 'mobile' | 'desktop' {
        if (e.origin === 'server') return 'server'
        const p = (e.platform ?? '').toLowerCase()
        if (p.includes('ios') || p.includes('android') || p.includes('ipad') || p.includes('mobile')) return 'mobile'
        return 'desktop'
    }

    function levelVariant(level: LogLevel): 'destructive' | 'warning' | 'info' {
        return level === 'error' ? 'destructive' : level === 'warning' ? 'warning' : 'info'
    }

    function formatEntry(e: LogEntry): string {
        const head = `[${e.level.toUpperCase()}] ${formatAbsolute(e.timestamp)} — ${e.message}${e.count > 1 ? ` (×${e.count})` : ''}`
        const meta = `origin=${e.origin}${e.source ? ` source=${e.source}` : ''}${e.platform ? ` platform=${e.platform}` : ''}${e.clientId ? ` client=${e.clientId}` : ''}`
        const desc = e.description ? `\n${e.description}` : ''
        return `${head}\n${meta}${desc}`
    }

    async function copyEntry(e: LogEntry) {
        try {
            await writeSystemClipboard(formatEntry(e))
            notifySuccess(language.systemLogsCopied)
        } catch (err) {
            notifyError(String(err))
        }
    }

    async function copyAllFiltered() {
        try {
            const text = displayed.map(formatEntry).join('\n\n---\n\n')
            await writeSystemClipboard(text)
            notifySuccess(language.systemLogsCopied)
        } catch (err) {
            notifyError(String(err))
        }
    }

    function deviceLabel(e: LogEntry): string {
        if (e.origin === 'server') return `${e.platform ?? 'server'}`
        return `${e.platform ?? 'unknown'}${e.clientId ? ` #${e.clientId}` : ''}`
    }

    $effect(() => {
        if (settingsMenu.adminStats !== 0) return
        loadInitial()
    })

</script>

{#snippet requestLogSettings()}
    <SettingLayout variant="row" title={language.requestLogsStorage}
        description={requestStorageError ?? (requestStorage
            ? language.requestLogsStorageUsage(Number((requestStorage.currentBytes / MB).toFixed(1)), requestStorage.maxBytes / MB)
            : language.systemLogsLoading)} className="border-0 py-0">
        {#snippet control()}
            {#if requestStorage}
                <div class="flex items-center gap-2">
                    <NumberInput className="w-24" size="sm" min={requestStorage.minBytes / MB} step={1}
                        bind:value={requestLimitMB} disabled={requestLimitSaving}
                        ariaLabel={language.backupSnapshotLimitsBytes} onCommit={saveRequestLimit} />
                    <span class="text-subtext text-xs shrink-0">MB</span>
                </div>
            {/if}
        {/snippet}
    </SettingLayout>
    <p class="text-xs text-subtext mt-2">{language.help.requestLogsStorageDesc}</p>
{/snippet}

<SettingPage title={language.adminAndStats}>
    <SettingTabs tabs={[
        { label: language.systemLogs, value: 0 },
        { label: language.requestLogs, value: 1, contextMenu: requestLogSettings, onContextMenuOpen: loadRequestStorage },
        { label: language.usage, value: 2 },
    ]} bind:selected={settingsMenu.adminStats} />

    {#if settingsMenu.adminStats === 0}
    <div class="flex flex-col gap-3 mb-4">
        <SettingLayout variant="filter" title={language.systemLogsFilters} bind:open={filtersOpen}
            activeCount={activeFilterCount} clearLabel={language.systemLogsFilterClear} onClear={clearAllFilters}>
            <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
                <div class="flex flex-col gap-1 text-xs text-subtext">
                    <span>{language.systemLogsFilterLevel}</span>
                    <Select bind:value={levelFilter} size="sm">
                        <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                        <SelectOption value="error">{language.systemLogsLevelError}</SelectOption>
                        <SelectOption value="warning">{language.systemLogsLevelWarning}</SelectOption>
                        <SelectOption value="info">{language.systemLogsLevelInfo}</SelectOption>
                    </Select>
                </div>
                <div class="flex flex-col gap-1 text-xs text-subtext">
                    <span>{language.systemLogsFilterOrigin}</span>
                    <Select bind:value={originFilter} size="sm">
                        <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                        <SelectOption value="client">{language.systemLogsOriginClient}</SelectOption>
                        <SelectOption value="server">{language.systemLogsOriginServer}</SelectOption>
                    </Select>
                </div>
                <div class="flex flex-col gap-1 text-xs text-subtext">
                    <span>{language.systemLogsFilterSource}</span>
                    <Select bind:value={sourceFilter} size="sm">
                        <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                        {#each availableSources as src (src)}<SelectOption value={src}>{src}</SelectOption>{/each}
                    </Select>
                </div>
                <div class="flex flex-col gap-1 text-xs text-subtext">
                    <span>{language.systemLogsFilterDevice}</span>
                    <Select bind:value={deviceFilter} size="sm">
                        <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                        {#each availableDevices as dev (dev.key)}<SelectOption value={dev.key}>{deviceLabel(dev.entry)}</SelectOption>{/each}
                    </Select>
                </div>
            </div>
            <SettingLayout variant="row" title={language.systemLogsExplicitOnly} description={language.help.systemLogsExplicitOnlyHint} className="!border-t-0">
                {#snippet control()}<Switch bind:checked={explicitOnly} />{/snippet}
            </SettingLayout>
        </SettingLayout>

        <SettingLayout variant="search">
            <Input bind:value={search} placeholder={language.systemLogsSearchPlaceholder} />
            {#snippet control()}
            <Button variant="outline" size="default" onclick={copyAllFiltered}>
                <CopyIcon />
                <span class="hidden sm:inline">{language.systemLogsCopyAll}</span>
            </Button>
            <Button variant="destructive" size="default" onclick={handleClearAll}>
                <Trash2Icon />
                <span class="hidden sm:inline">{language.systemLogsClearAll}</span>
            </Button>
            {/snippet}
        </SettingLayout>
    </div>

    <SettingLayout variant="status" shownCount={displayed.length} totalCount={totalCount} {loading}
        error={loadError ? `${language.systemLogsFailedLoad}: ${loadError}` : null} />

    {#if !loading && !loadError && displayed.length === 0}
        <div class="flex flex-col items-center justify-center text-center py-16 border border-darkborderc rounded-md bg-darkbg/30">
            <ScrollTextIcon size={48} class="text-subtext mb-3 opacity-50" />
            {#if search.trim() || activeFilterCount > 0 || entries.length > 0}
                <EmptyState />
            {:else}
                <EmptyState title={language.systemLogsEmpty} description={language.systemLogsEmptyDesc} />
            {/if}
        </div>
    {:else}
        <SettingLayout variant="list">
                {#each displayed as entry (entry.id)}
                    <Collapsible.Root
                        open={expanded[entry.id] === true}
                        onOpenChange={(v) => { expanded = { ...expanded, [entry.id]: v } }}
                    >
                        <Collapsible.Trigger class="w-full text-left group">
                            <SettingLayout variant="item" className="gap-2 risu-interactive-surface group-focus-visible:bg-selected/30">
                            <Badge variant={levelVariant(entry.level)} className="shrink-0">
                                {#if entry.level === 'error'}
                                    <CircleXIcon size={12} />
                                {:else if entry.level === 'warning'}
                                    <TriangleAlertIcon size={12} />
                                {:else}
                                    <InfoIcon size={12} />
                                {/if}
                                <span class="hidden sm:inline">{entry.level}</span>
                            </Badge>

                            <Tooltip className="max-w-none max-h-none overflow-visible break-normal px-2 py-1 leading-normal">
                                {#snippet trigger(props)}
                                    <span {...props} class="text-subtext text-xs shrink-0 tabular-nums cursor-help">
                                        {
                                            // Use a span to avoid nesting a button inside the collapsible trigger.
                                            formatRelative(entry.timestamp)
                                        }
                                    </span>
                                {/snippet}
                                {formatAbsolute(entry.timestamp)}
                            </Tooltip>

                            <span class="flex-1 min-w-0 truncate text-sm text-maintext">{entry.message}</span>

                            {#if entry.count > 1}
                                <Badge variant="outline" className="shrink-0 tabular-nums">×{entry.count}</Badge>
                            {/if}

                            <span
                                class="shrink-0 cursor-pointer"
                                onclick={(e) => { e.stopPropagation(); deviceFilter = deviceFilter === deviceKey(entry) ? '' : deviceKey(entry) }}
                            >
                                <Badge variant={deviceFilter === deviceKey(entry) ? 'secondary' : 'default'}>
                                    {#if deviceKind(entry) === 'server'}
                                        <ServerIcon size={12} />
                                    {:else if deviceKind(entry) === 'mobile'}
                                        <SmartphoneIcon size={12} />
                                    {:else}
                                        <MonitorIcon size={12} />
                                    {/if}
                                    <span class="hidden md:inline text-[10px]">{deviceLabel(entry)}</span>
                                </Badge>
                            </span>

                            <ChevronDownIcon size={16} class="shrink-0 text-subtext transition-transform group-data-[state=open]:rotate-180" />
                            </SettingLayout>
                        </Collapsible.Trigger>

                        <Collapsible.Content class="bg-darkbg/60">
                            <div class="p-3 text-xs text-subtext space-y-2">
                                {#if entry.description}
                                    <pre class="whitespace-pre-wrap break-all bg-lightbg/50 border border-darkborderc/50 rounded p-2 text-maintext font-mono">{entry.description}</pre>
                                {/if}
                                <div class="flex flex-wrap gap-x-4 gap-y-1">
                                    <span><span class="text-subtext/70">timestamp:</span> {formatAbsolute(entry.timestamp)}</span>
                                    <span><span class="text-subtext/70">origin:</span> {entry.origin}</span>
                                    {#if entry.source}<span><span class="text-subtext/70">source:</span> {entry.source}</span>{/if}
                                    {#if entry.platform}<span><span class="text-subtext/70">platform:</span> {entry.platform}</span>{/if}
                                    {#if entry.clientId}<span><span class="text-subtext/70">client:</span> #{entry.clientId}</span>{/if}
                                </div>
                                {#if entry.userAgent}
                                    <div class="break-all"><span class="text-subtext/70">user-agent:</span> {entry.userAgent}</div>
                                {/if}
                                <div class="pt-1 flex gap-2">
                                    <Button variant="outline" size="sm" onclick={() => copyEntry(entry)}>
                                        <CopyIcon />
                                        <span>{language.systemLogsCopyEntry}</span>
                                    </Button>
                                    <Button variant="destructive" size="sm" onclick={() => deleteEntry(entry)}>
                                        <Trash2Icon />
                                        <span>{language.systemLogsDeleteEntry}</span>
                                    </Button>
                                </div>
                            </div>
                        </Collapsible.Content>
                    </Collapsible.Root>
                {/each}
        </SettingLayout>
    {/if}

    {#if hasMore}
        <div class="flex justify-center mt-3">
            <Button variant="outline" size="sm" disabled={loadingMore} onclick={loadMore}>
                {loadingMore ? language.systemLogsLoading : language.systemLogsLoadMore}
            </Button>
        </div>
    {/if}
    {:else if settingsMenu.adminStats === 1}
    <RequestLogsPanel revision={requestLogsRevision} />
    {:else if settingsMenu.adminStats === 2}
    <UsagePanel />
    {/if}
</SettingPage>
