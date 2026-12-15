<script lang="ts">
    import { untrack } from 'svelte'
    import { formatLogTimestamp } from './logTime'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Input from '../../UI/components/Input.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import Tooltip from '../../UI/components/Tooltip.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import { Collapsible } from 'bits-ui'
    import { CopyIcon, Trash2Icon, ChevronDownIcon, ScrollTextIcon } from '@lucide/svelte'
    import { alertConfirm, alertConfirmMulti, notifyError, notifySuccess, type AlertAction } from 'src/ts/alert.svelte'
    import {
        clearFetchLogs,
        clearServerFetchLogs,
        deleteFetchLog,
        deleteServerFetchLog,
        getServerFetchLogById,
        getServerFetchLogs,
        type FetchLog,
        type FetchLogSummary,
    } from 'src/ts/globalApi.svelte'
    import { language, getCurrentLocale } from 'src/lang'
    import { writeSystemClipboard } from 'src/ts/clipboard/keiClipboard.svelte'
    import { formatResponseBody } from 'src/ts/requestLogFormat'
    import RequestLogDetail from 'src/lib/UI/RequestLogDetail.svelte'

    const LIST_LIMIT = 100
    let { revision = 0 }: { revision?: number } = $props()

    let requestExpanded = $state<Record<string, boolean>>({})
    let serverRequestLogs = $state<FetchLogSummary[]>([])
    let requestLogsTotal = $state(0)
    let requestLogDetails = $state<Record<string, FetchLog>>({})
    let requestDetailLoading = $state<Record<string, boolean>>({})
    let requestDetailErrors = $state<Record<string, string>>({})
    let requestDetailRevision = 0
    let requestLogsLoading = $state(false)
    let requestLogsLoadingMore = $state(false)
    let requestLogsHasMore = $state(false)
    let requestLogsError = $state<string | null>(null)
    let requestSearch = $state('')
    const requestQuery = $derived(requestSearch.trim())
    // Paging must keep the query its first page was fetched with.
    let requestLoadedQuery = ''
    let requestLoadGeneration = 0
    let filtersOpen = $state(false)
    let resultFilter = $state<'' | 'success' | 'failure'>('')
    let providerFilter = $state('')
    let modelFilter = $state('')
    const activeFilterCount = $derived(Number(!!resultFilter) + Number(!!providerFilter) + Number(!!modelFilter))
    const clearFilters = () => {
        resultFilter = ''
        providerFilter = ''
        modelFilter = ''
    }
    const requestLogs = $derived(serverRequestLogs)
    const uniqueSorted = (values: (string | undefined)[]) =>
        [...new Set(values.filter((value): value is string => !!value))].sort((a, b) => a.localeCompare(b))
    const availableProviders = $derived(uniqueSorted(requestLogs.map(log => log.provider)))
    const availableModels = $derived(
        uniqueSorted(
            requestLogs.filter(log => !providerFilter || log.provider === providerFilter).map(log => log.model),
        ),
    )
    const displayedRequestLogs = $derived(
        requestLogs.filter(
            log =>
                (!resultFilter || log.success === (resultFilter === 'success')) &&
                (!providerFilter || log.provider === providerFilter) &&
                (!modelFilter || log.model === modelFilter),
        ),
    )

    function formatRequestLogTime(log: { timestamp?: number; date: string }): string {
        if (!log.timestamp) return log.date
        return formatLogTimestamp(log.timestamp)
    }

    function number(value?: number): string {
        return value === undefined ? '—' : value.toLocaleString(getCurrentLocale())
    }

    function requestModel(log: FetchLogSummary): string {
        return log.model ?? log.provider ?? language.usageUnknownModel
    }

    function formatDuration(durationMs?: number | null): string {
        if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) return '—'
        if (durationMs < 1_000) return `${durationMs} ms`
        if (durationMs < 10_000) return `${(durationMs / 1_000).toFixed(2)} s`
        if (durationMs < 60_000) return `${(durationMs / 1_000).toFixed(1)} s`
        const minutes = Math.floor(durationMs / 60_000)
        const seconds = Math.floor((durationMs % 60_000) / 1_000)
        return `${minutes}m ${seconds}s`
    }

    async function loadServerRequestLogs() {
        const generation = ++requestLoadGeneration
        const query = requestQuery
        requestDetailRevision += 1
        requestLogsLoading = true
        requestLogsError = null
        requestExpanded = {}
        requestLogDetails = {}
        requestDetailLoading = {}
        requestDetailErrors = {}
        try {
            const page = await getServerFetchLogs({ limit: LIST_LIMIT, search: query })
            if (generation !== requestLoadGeneration) return
            requestLoadedQuery = query
            serverRequestLogs = page.content
            requestLogsTotal = page.total
            requestLogsHasMore = page.content.length > 0 && page.content.length < page.total
        } catch (err) {
            if (generation !== requestLoadGeneration) return
            requestLogsError = err instanceof Error ? err.message : String(err)
        } finally {
            if (generation === requestLoadGeneration) requestLogsLoading = false
        }
    }

    async function loadMoreServerRequestLogs() {
        if (requestLogsLoading || requestLogsLoadingMore || !requestLogsHasMore || serverRequestLogs.length === 0)
            return
        const generation = requestLoadGeneration
        requestLogsLoadingMore = true
        requestLogsError = null
        try {
            const page = await getServerFetchLogs({
                limit: LIST_LIMIT,
                beforeId: serverRequestLogs[serverRequestLogs.length - 1].id,
                search: requestLoadedQuery,
            })
            if (generation !== requestLoadGeneration) return
            const existing = new Set(serverRequestLogs.map(log => log.id))
            const fresh = page.content.filter(log => !existing.has(log.id))
            serverRequestLogs = [...serverRequestLogs, ...fresh]
            requestLogsTotal = page.total
            requestLogsHasMore = fresh.length > 0 && serverRequestLogs.length < page.total
        } catch (err) {
            if (generation !== requestLoadGeneration) return
            requestLogsError = err instanceof Error ? err.message : String(err)
        } finally {
            requestLogsLoadingMore = false
        }
    }

    async function loadRequestLogDetails(id: string) {
        if (requestLogDetails[id] || requestDetailLoading[id]) return
        const revision = requestDetailRevision
        requestDetailLoading = { ...requestDetailLoading, [id]: true }
        const { [id]: _, ...remainingErrors } = requestDetailErrors
        requestDetailErrors = remainingErrors
        try {
            const detail = await getServerFetchLogById(id)
            if (revision !== requestDetailRevision) return
            requestLogDetails = { ...requestLogDetails, [id]: detail }
        } catch (err) {
            if (revision !== requestDetailRevision) return
            requestDetailErrors = {
                ...requestDetailErrors,
                [id]: err instanceof Error ? err.message : String(err),
            }
        } finally {
            if (revision === requestDetailRevision) {
                const { [id]: _, ...remainingLoading } = requestDetailLoading
                requestDetailLoading = remainingLoading
            }
        }
    }

    function handleRequestLogOpen(id: string, open: boolean) {
        requestExpanded = { ...requestExpanded, [id]: open }
        if (open) void loadRequestLogDetails(id)
    }

    async function handleClearRequestLogs() {
        const actions: AlertAction[] = [
            { label: language.requestLogsClearPayload, variant: 'destructive' },
            { label: language.requestLogsClearAll, variant: 'destructive' },
        ]
        const selection = await alertConfirmMulti(language.deleteAll, actions)
        if (selection < 0) return
        const scope = selection === 0 ? 'payload' : 'all'
        const confirmation =
            scope === 'payload' ? language.requestLogsClearPayloadConfirm : language.requestLogsClearConfirm
        if (!(await alertConfirm(confirmation))) return
        try {
            await clearServerFetchLogs(scope)
            clearFetchLogs(scope)
            await loadServerRequestLogs()
        } catch (err) {
            notifyError(language.systemLogsFailedLoad, {
                description: err instanceof Error ? err.message : String(err),
                source: 'request-logs-page',
            })
        }
    }

    function formatRequestLog(log: FetchLog): string {
        return [
            `${formatRequestLogTime(log)} — ${log.url}`,
            `success: ${log.success}${log.status !== undefined ? ` · status: ${log.status}` : ''}`,
            '',
            'Request Header',
            log.header,
            '',
            'Request Body',
            log.body,
            '',
            'Response Body',
            formatResponseBody(log),
        ].join('\n')
    }

    async function copyRequestLog(log: FetchLog) {
        try {
            await writeSystemClipboard(formatRequestLog(log))
            notifySuccess(language.systemLogsCopied)
        } catch (err) {
            notifyError(String(err))
        }
    }

    async function deleteRequestLog(log: FetchLogSummary) {
        const ok = await alertConfirm(language.systemLogsDeleteConfirm)
        if (!ok) return
        try {
            await deleteServerFetchLog(log.id)
            deleteFetchLog(log.id)
            serverRequestLogs = serverRequestLogs.filter(entry => entry.id !== log.id)
            requestLogsTotal = Math.max(0, requestLogsTotal - 1)
            requestLogsHasMore = serverRequestLogs.length < requestLogsTotal
            const { [log.id]: _, ...rest } = requestExpanded
            requestExpanded = rest
            const { [log.id]: _detail, ...remainingDetails } = requestLogDetails
            requestLogDetails = remainingDetails
            const { [log.id]: _loading, ...remainingLoading } = requestDetailLoading
            requestDetailLoading = remainingLoading
            const { [log.id]: _error, ...remainingErrors } = requestDetailErrors
            requestDetailErrors = remainingErrors
        } catch (err) {
            await loadServerRequestLogs()
            notifyError(language.systemLogsFailedLoad, {
                description: err instanceof Error ? err.message : String(err),
                source: 'request-logs-page',
            })
        }
    }

    $effect(() => {
        void revision
        void requestQuery
        untrack(() => loadServerRequestLogs())
    })
</script>

<div class="flex flex-col gap-3 mb-4">
    <SettingLayout
        variant="filter"
        title={language.systemLogsFilters}
        bind:open={filtersOpen}
        activeCount={activeFilterCount}
        clearLabel={language.systemLogsFilterClear}
        onClear={clearFilters}
    >
        <div class="grid grid-cols-2 md:grid-cols-3 gap-2">
            <div class="flex flex-col gap-1 text-xs text-subtext">
                <span>{language.requestLogsFilterResult}</span>
                <Select bind:value={resultFilter} size="sm">
                    <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                    <SelectOption value="success">{language.requestLogsResultSuccess}</SelectOption>
                    <SelectOption value="failure">{language.requestLogsResultFailure}</SelectOption>
                </Select>
            </div>
            <div class="flex flex-col gap-1 text-xs text-subtext">
                <span>{language.provider}</span>
                <Select bind:value={providerFilter} size="sm" onchange={() => (modelFilter = '')}>
                    <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                    {#each availableProviders as provider (provider)}<SelectOption value={provider}>
                            {provider}
                        </SelectOption>{/each}
                </Select>
            </div>
            <div class="flex flex-col gap-1 text-xs text-subtext">
                <span>{language.model}</span>
                <Select bind:value={modelFilter} size="sm">
                    <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                    {#each availableModels as model (model)}<SelectOption value={model}>{model}</SelectOption>{/each}
                </Select>
            </div>
        </div>
    </SettingLayout>

    <SettingLayout variant="search">
        <Input bind:value={requestSearch} commitMode="debounce" placeholder={language.requestLogsSearchPlaceholder} />
        {#snippet control()}
            <Button variant="destructive" size="default" onclick={handleClearRequestLogs}>
                <Trash2Icon />
                <span class="hidden sm:inline">{language.deleteAll}</span>
            </Button>
        {/snippet}
    </SettingLayout>
</div>

<SettingLayout
    variant="status"
    shownCount={displayedRequestLogs.length}
    totalCount={requestLogsTotal}
    loading={requestLogsLoading}
    error={requestLogsError ? `${language.systemLogsFailedLoad}: ${requestLogsError}` : null}
/>

{#if !requestLogsLoading && !requestLogsError && displayedRequestLogs.length === 0}
    <div
        class="flex flex-col items-center justify-center text-center py-16 border border-darkborderc rounded-md bg-darkbg/30"
    >
        <ScrollTextIcon size={48} class="text-subtext mb-3 opacity-50" />
        {#if requestQuery || activeFilterCount > 0}
            <EmptyState />
        {:else}
            <EmptyState title={language.noRequestLogs} description={language.requestLogsEmptyDesc} />
        {/if}
    </div>
{:else if displayedRequestLogs.length > 0}
    <SettingLayout variant="list">
        {#each displayedRequestLogs as log (log.id)}
            <Collapsible.Root
                open={requestExpanded[log.id] === true}
                onOpenChange={v => handleRequestLogOpen(log.id, v)}
            >
                <Collapsible.Trigger class="w-full text-left group">
                    <SettingLayout
                        variant="item"
                        className="risu-interactive-surface group-focus-visible:bg-selected/30"
                    >
                        <div
                            class="grid w-full min-w-0 grid-cols-[2.75rem_5rem_minmax(0,1fr)_1rem] items-center gap-2 sm:grid-cols-[2.75rem_5rem_minmax(0,1fr)_4rem_7rem_1rem]"
                        >
                            <span
                                class="inline-flex justify-self-start items-center rounded-md border px-1.5 py-0.5 text-xs font-medium font-mono {log.success
                                    ? 'bg-success/20 text-success border-success/40'
                                    : 'bg-danger/20 text-danger border-danger/40'}"
                            >
                                {log.status ?? (log.success ? 'OK' : 'ERR')}
                            </span>
                            <Tooltip
                                className="max-w-none max-h-none overflow-visible break-normal px-2 py-1 leading-normal"
                            >
                                {#snippet trigger(props)}
                                    <span
                                        {...props}
                                        class="min-w-0 truncate whitespace-nowrap text-xs text-subtext tabular-nums cursor-help"
                                    >
                                        {log.date}
                                    </span>
                                {/snippet}
                                {formatRequestLogTime(log)}
                            </Tooltip>
                            <span class="flex min-w-0 items-center gap-2">
                                <span class="min-w-0 truncate text-sm text-maintext font-medium">
                                    {requestModel(log)}
                                </span>
                                {#if log.model && log.provider}
                                    <span class="shrink-0 hidden sm:inline text-xs text-subtext">{log.provider}</span>
                                {/if}
                            </span>
                            <span
                                class="hidden whitespace-nowrap text-right text-xs text-subtext tabular-nums sm:block"
                            >
                                {formatDuration(log.responseDurationMs)}
                            </span>
                            <span
                                class="hidden grid-cols-2 gap-2 whitespace-nowrap text-right text-xs text-subtext tabular-nums sm:grid"
                                aria-label={`${language.usageInputTokens} ${number(log.promptTokens)}, ${language.usageOutputTokens} ${number(log.completionTokens)}`}
                            >
                                <span>{number(log.promptTokens)}</span>
                                <span>{number(log.completionTokens)}</span>
                            </span>
                            <ChevronDownIcon
                                size={16}
                                class="justify-self-end text-subtext transition-transform group-data-[state=open]:rotate-180"
                            />
                        </div>
                    </SettingLayout>
                </Collapsible.Trigger>

                <Collapsible.Content class="bg-darkbg/60">
                    {const detail = $derived(requestLogDetails[log.id])}
                    {#if requestDetailLoading[log.id]}
                        <div class="p-4 text-sm text-subtext">{language.systemLogsLoading}</div>
                    {:else if requestDetailErrors[log.id]}
                        <div class="p-4 text-sm text-danger">
                            {language.systemLogsFailedLoad}: {requestDetailErrors[log.id]}
                        </div>
                    {:else if detail}
                        <div class="p-3 text-xs text-subtext space-y-4">
                            <RequestLogDetail log={detail} />
                            <div class="pt-1 flex gap-2">
                                {#if detail.payloadAvailable !== false}
                                    <Button variant="outline" size="sm" onclick={() => copyRequestLog(detail)}>
                                        <CopyIcon />
                                        <span>{language.copy}</span>
                                    </Button>
                                {/if}
                                <Button variant="destructive" size="sm" onclick={() => deleteRequestLog(log)}>
                                    <Trash2Icon />
                                    <span>{language.delete}</span>
                                </Button>
                            </div>
                        </div>
                    {/if}
                </Collapsible.Content>
            </Collapsible.Root>
        {/each}
    </SettingLayout>
{/if}

{#if requestLogsHasMore}
    <div class="flex justify-center mt-3">
        <Button variant="outline" size="sm" disabled={requestLogsLoadingMore} onclick={loadMoreServerRequestLogs}>
            {requestLogsLoadingMore ? language.systemLogsLoading : language.systemLogsLoadMore}
        </Button>
    </div>
{/if}
