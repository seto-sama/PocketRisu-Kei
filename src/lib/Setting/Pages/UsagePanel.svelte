<script lang="ts">
    import { untrack } from 'svelte'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Input from '../../UI/components/Input.svelte'
    import DateTimeInput from '../../UI/components/DateTimeInput.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import Help from 'src/lib/Others/Help.svelte'
    import Tooltip from '../../UI/components/Tooltip.svelte'
    import { Trash2Icon, ChartNoAxesColumnIcon, ListIcon } from '@lucide/svelte'
    import { alertConfirm, alertMd, notifyError } from 'src/ts/alert.svelte'
    import { forageStorage } from 'src/ts/globalApi.svelte'
    import { getSyncClientId } from 'src/ts/storage/nodeStorage'
    import { language, getCurrentLocale } from 'src/lang'
    import { DBState } from 'src/ts/stores.svelte'
    import { getModelsDevCatalog } from 'src/ts/preset/registry/remote'
    import { estimateModelsDevUsageCost } from 'src/ts/model/usagePricing'
    import HorizontalWheelScroller from '../../UI/components/HorizontalWheelScroller.svelte'

    type UsagePeriod = 'day' | 'week' | 'month' | 'custom'

    const LIST_LIMIT = 100
    const MAX_CHART_BUCKETS = 60

    interface UsageEntry {
        jobId: string
        timestamp: number
        chatId?: string
        provider?: string
        model?: string
        promptTokens?: number
        completionTokens?: number
        totalTokens?: number
        cachedTokens?: number
        cacheReadTokens?: number
        cacheCreationTokens?: number
        reasoningTokens?: number
        serviceTier?: string
        gatewayCost?: number
        estimatedCostUsd?: number
    }

    type UsageSummaryEntry = Omit<UsageEntry, 'jobId' | 'chatId'>

    interface UsageTotals {
        requests: number
        promptTokens: number
        completionTokens: number
        totalTokens: number
        cachedTokens: number
        cacheReadTokens: number
        cacheCreationTokens: number
        reasoningTokens: number
    }

    interface UsageBucket {
        key: string
        label: string
        title: string
        promptTokens: number
        completionTokens: number
        cachedTokens: number
        reasoningTokens: number
        estimatedCostUsd: number
    }

    const emptyTotals = (): UsageTotals => ({
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        cachedTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        reasoningTokens: 0,
    })

    let entries = $state<UsageEntry[]>([])
    let summaryEntries = $state<UsageSummaryEntry[]>([])
    let totalCount = $state(0)
    let loading = $state(false)
    let loadingMore = $state(false)
    let hasMore = $state(false)
    let loadError = $state<string | null>(null)
    let entrySearch = $state('')
    const entryQuery = $derived(entrySearch.trim())
    // Paging must keep the query its first page was fetched with.
    let loadedQuery = ''
    let summaryRangeKey = ''
    let period = $state<UsagePeriod>('week')
    let filtersOpen = $state(false)
    function showCumulativeActivity() {
        let mdTable = '| Type | Value |\n| --- | --- |\n'
        const statistics = DBState.db.statics
        for (const key in statistics) {
            mdTable += `| ${key} | ${statistics[key]} |\n`
        }
        mdTable += `\n\n<small>${language.staticsDisclaimer}</small>`
        alertMd(mdTable, { closeOnly: true })
    }

    function toDateTimeInput(timestamp: number): string {
        const date = new Date(timestamp)
        const local = new Date(timestamp - date.getTimezoneOffset() * 60_000)
        return local.toISOString().slice(0, 16)
    }

    function startOfLocalDay(timestamp: number): number {
        const date = new Date(timestamp)
        date.setHours(0, 0, 0, 0)
        return date.getTime()
    }

    function localDaysAgo(timestamp: number, days: number): number {
        const date = new Date(startOfLocalDay(timestamp))
        date.setDate(date.getDate() - days)
        return date.getTime()
    }

    function localDayOrdinal(timestamp: number): number {
        const date = new Date(timestamp)
        return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
    }

    const initialEnd = Date.now() + 60_000
    let rangeStart = $state(toDateTimeInput(localDaysAgo(initialEnd, 6)))
    let rangeEnd = $state(toDateTimeInput(initialEnd))

    function setPeriod(next: Exclude<UsagePeriod, 'custom'>) {
        const end = Date.now() + 60_000
        const start = next === 'day' ? end - 86_400_000 : localDaysAgo(end, next === 'week' ? 6 : 29)
        period = next
        rangeStart = toDateTimeInput(start)
        rangeEnd = toDateTimeInput(end)
    }

    const range = $derived.by(() => {
        const start = new Date(rangeStart).getTime()
        const end = new Date(rangeEnd).getTime()
        return {
            start: Number.isFinite(start) ? start : 0,
            end: Number.isFinite(end) ? end : 0,
        }
    })

    const rangeEntries = $derived.by(() => {
        if (range.end < range.start) return []
        return entries.filter(entry => entry.timestamp >= range.start && entry.timestamp <= range.end)
    })

    const displayedEntries = $derived(rangeEntries)

    const totals = $derived.by(() => {
        const result = emptyTotals()
        for (const entry of summaryEntries) {
            result.requests += 1
            result.promptTokens += entry.promptTokens ?? 0
            result.completionTokens += entry.completionTokens ?? 0
            result.totalTokens += entry.totalTokens ?? (entry.promptTokens ?? 0) + (entry.completionTokens ?? 0)
            result.cachedTokens += entry.cachedTokens ?? 0
            result.cacheReadTokens += entry.cacheReadTokens ?? 0
            result.cacheCreationTokens += entry.cacheCreationTokens ?? 0
            result.reasoningTokens += entry.reasoningTokens ?? 0
        }
        return result
    })

    const chartBuckets = $derived.by(() => {
        const locale = getCurrentLocale()
        const duration = Math.max(0, range.end - range.start)
        const hourly = duration <= 2 * 86_400_000
        const unitMs = hourly ? 3_600_000 : 86_400_000
        const bucketStart = hourly ? Math.floor(range.start / unitMs) * unitMs : startOfLocalDay(range.start)
        const dayCount = hourly ? 1 : Math.max(1, localDayOrdinal(range.end) - localDayOrdinal(bucketStart) + 1)
        const daysPerBucket = hourly ? 1 : Math.max(1, Math.ceil(dayCount / MAX_CHART_BUCKETS))
        const count = hourly
            ? Math.max(1, Math.ceil((range.end - bucketStart) / unitMs))
            : Math.ceil(dayCount / daysPerBucket)
        const buckets: UsageBucket[] = []

        for (let index = 0; index < count; index++) {
            const date = new Date(bucketStart)
            if (hourly) date.setTime(bucketStart + index * unitMs)
            else date.setDate(date.getDate() + index * daysPerBucket)
            const bucketEnd = new Date(date)
            if (!hourly && daysPerBucket > 1) {
                bucketEnd.setDate(bucketEnd.getDate() + daysPerBucket - 1)
                if (bucketEnd.getTime() > range.end) bucketEnd.setTime(range.end)
            }
            const showLabel = hourly ? index % 3 === 0 : count <= 7 || index === 0 || (index + 1) % 5 === 0
            buckets.push({
                key: String(date.getTime()),
                label: showLabel
                    ? hourly
                        ? `${String(date.getHours()).padStart(2, '0')}:00`
                        : `${date.getMonth() + 1}/${date.getDate()}`
                    : '',
                title: hourly
                    ? date.toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric' })
                    : daysPerBucket === 1
                      ? date.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' })
                      : `${date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })} – ${bucketEnd.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })}`,
                promptTokens: 0,
                completionTokens: 0,
                cachedTokens: 0,
                reasoningTokens: 0,
                estimatedCostUsd: 0,
            })
        }

        for (const entry of summaryEntries) {
            const index = hourly
                ? Math.floor((entry.timestamp - bucketStart) / unitMs)
                : Math.floor((localDayOrdinal(entry.timestamp) - localDayOrdinal(bucketStart)) / daysPerBucket)
            if (index < 0 || index >= buckets.length) continue
            buckets[index].promptTokens += entry.promptTokens ?? 0
            buckets[index].completionTokens += entry.completionTokens ?? 0
            buckets[index].cachedTokens += (entry.cachedTokens ?? 0) + (entry.cacheReadTokens ?? 0)
            buckets[index].reasoningTokens += entry.reasoningTokens ?? 0
            buckets[index].estimatedCostUsd += entry.estimatedCostUsd ?? 0
        }
        return buckets
    })

    const chartTokenMax = $derived(
        Math.max(0, ...chartBuckets.map(bucket => bucket.promptTokens + bucket.completionTokens)),
    )
    const chartMax = $derived(Math.max(chartTokenMax, ...chartBuckets.map(bucket => bucket.estimatedCostUsd * 100_000)))
    const chartCostPoints = $derived(
        chartBuckets.map((bucket, index) => {
            const x = chartBuckets.length > 0 ? ((index + 0.5) / chartBuckets.length) * 100 : 0
            const y = chartMax > 0 ? 100 - ((bucket.estimatedCostUsd * 100_000) / chartMax) * 100 : 100
            return { x, y }
        }),
    )
    const chartCostPolyline = $derived(chartCostPoints.map(point => `${point.x},${point.y}`).join(' '))
    const chartScrollable = $derived(chartBuckets.length > 30)

    function number(value?: number): string {
        return (value ?? 0).toLocaleString(getCurrentLocale())
    }

    function formatTime(timestamp: number): string {
        return new Date(timestamp).toLocaleString(getCurrentLocale())
    }

    function formatCost(value?: number): string {
        if (value === undefined || value === null) return ''
        const roundedUp = Math.ceil(value * 1_000) / 1_000
        return `$${roundedUp.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}`
    }

    async function fetchUsagePage(targetRange: { start: number; end: number }, search: string, beforeId?: string) {
        const auth = await forageStorage.createAuth()
        const params = new URLSearchParams({
            limit: String(LIST_LIMIT),
            start: String(targetRange.start),
            end: String(targetRange.end),
        })
        if (beforeId) params.set('before_id', beforeId)
        if (search) params.set('q', search)
        const response = await fetch(`/api/logs/usage?${params.toString()}`, {
            headers: { 'risu-auth': auth },
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const json = await response.json()
        return {
            entries: (json.content ?? []) as UsageEntry[],
            total: Number(json.total) || 0,
        }
    }

    async function fetchUsageSummary(targetRange: { start: number; end: number }) {
        const auth = await forageStorage.createAuth()
        const params = new URLSearchParams({
            start: String(targetRange.start),
            end: String(targetRange.end),
        })
        const response = await fetch(`/api/logs/usage/summary?${params.toString()}`, {
            headers: { 'risu-auth': auth },
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const json = await response.json()
        return (json.content ?? []) as UsageSummaryEntry[]
    }

    let usageFetchGeneration = 0

    async function loadUsage(targetRange: { start: number; end: number }, query: string, refreshSummary = false) {
        const generation = ++usageFetchGeneration
        const rangeKey = `${targetRange.start}:${targetRange.end}`
        loading = true
        loadError = null
        try {
            const [page, summary, catalog] = await Promise.all([
                fetchUsagePage(targetRange, query),
                refreshSummary || rangeKey !== summaryRangeKey ? fetchUsageSummary(targetRange) : null,
                getModelsDevCatalog(),
            ])
            if (generation !== usageFetchGeneration) return
            loadedQuery = query
            entries = page.entries.map(entry => ({
                ...entry,
                estimatedCostUsd: estimateModelsDevUsageCost(catalog, entry),
            }))
            if (summary) {
                summaryRangeKey = rangeKey
                summaryEntries = summary.map(entry => ({
                    ...entry,
                    estimatedCostUsd: estimateModelsDevUsageCost(catalog, entry),
                }))
            }
            totalCount = page.total
            hasMore = page.entries.length > 0 && page.entries.length < page.total
        } catch (error) {
            if (generation !== usageFetchGeneration) return
            loadError = error instanceof Error ? error.message : String(error)
        } finally {
            if (generation === usageFetchGeneration) loading = false
        }
    }

    async function loadMoreUsage() {
        if (loading || loadingMore || !hasMore || entries.length === 0) return
        loadingMore = true
        loadError = null
        const targetRange = range
        const generation = usageFetchGeneration
        try {
            const [page, catalog] = await Promise.all([
                fetchUsagePage(targetRange, loadedQuery, entries[entries.length - 1].jobId),
                getModelsDevCatalog(),
            ])
            if (generation !== usageFetchGeneration) return
            const existing = new Set(entries.map(entry => entry.jobId))
            const fresh = page.entries
                .filter(entry => !existing.has(entry.jobId))
                .map(entry => ({
                    ...entry,
                    estimatedCostUsd: estimateModelsDevUsageCost(catalog, entry),
                }))
            entries = [...entries, ...fresh]
            totalCount = page.total
            hasMore = fresh.length > 0 && entries.length < page.total
        } catch (error) {
            notifyError(error)
        } finally {
            loadingMore = false
        }
    }

    async function clearUsage() {
        if (!(await alertConfirm(language.usageClearConfirm))) return
        try {
            const auth = await forageStorage.createAuth()
            const response = await fetch('/api/logs/usage', {
                method: 'DELETE',
                headers: {
                    'risu-auth': auth,
                    'x-sync-client-id': getSyncClientId(),
                },
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            entries = []
            summaryEntries = []
            totalCount = 0
            hasMore = false
        } catch (error) {
            notifyError(error)
        }
    }

    async function deleteEntry(entry: UsageEntry) {
        if (!(await alertConfirm(language.usageDeleteConfirm))) return
        try {
            const auth = await forageStorage.createAuth()
            const response = await fetch(`/api/logs/usage/${encodeURIComponent(entry.jobId)}`, {
                method: 'DELETE',
                headers: {
                    'risu-auth': auth,
                    'x-sync-client-id': getSyncClientId(),
                },
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            entries = entries.filter(item => item.jobId !== entry.jobId)
            await loadUsage(range, entryQuery, true)
        } catch (error) {
            notifyError(error)
        }
    }

    $effect(() => {
        const targetRange = { start: range.start, end: range.end }
        const query = entryQuery
        untrack(() => loadUsage(targetRange, query))
    })
</script>

<div class="flex flex-col gap-4">
    <div class="flex flex-col gap-3">
        <SettingLayout variant="filter" title={language.systemLogsFilters} bind:open={filtersOpen}>
            {#snippet control()}
                <Button variant="outline" size="sm" onclick={showCumulativeActivity}>
                    {language.cumulativeActivity}
                </Button>
            {/snippet}
            <div class="grid grid-cols-1 items-end gap-2 pb-1 md:grid-cols-4">
                <div class="flex flex-col gap-1 text-xs text-subtext min-w-0">
                    <span>{language.usageDateFilter}</span>
                    <Select
                        bind:value={period}
                        size="sm"
                        onchange={e => {
                            const next = e.currentTarget.value as UsagePeriod
                            if (next !== 'custom') setPeriod(next)
                        }}
                    >
                        <SelectOption value="day">{language.usagePeriodDay}</SelectOption>
                        <SelectOption value="week">{language.usagePeriodWeek}</SelectOption>
                        <SelectOption value="month">{language.usagePeriodMonth}</SelectOption>
                        <SelectOption value="custom">{language.usagePeriodCustom}</SelectOption>
                    </Select>
                </div>
                <div class="grid min-w-0 grid-cols-1 gap-2 md:col-span-3 md:grid-cols-2">
                    <div class="flex flex-col gap-1 text-xs text-subtext min-w-0">
                        <span>{language.usageStartDate}</span>
                        <DateTimeInput bind:value={rangeStart} onchange={() => (period = 'custom')} />
                    </div>
                    <div class="flex flex-col gap-1 text-xs text-subtext min-w-0">
                        <span>{language.usageEndDate}</span>
                        <DateTimeInput bind:value={rangeEnd} onchange={() => (period = 'custom')} />
                    </div>
                </div>
            </div>
        </SettingLayout>

        <SettingLayout variant="search">
            <Input bind:value={entrySearch} commitMode="debounce" placeholder={language.usageSearchPlaceholder} />
            {#snippet control()}
                <Button variant="destructive" size="default" onclick={clearUsage} disabled={loading || loadingMore}>
                    <Trash2Icon />
                    {language.deleteAll}
                </Button>
            {/snippet}
        </SettingLayout>
    </div>

    <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
        <div class="rounded-md border border-darkborderc bg-darkbg/30 p-3">
            <div class="text-xs text-subtext">{language.usageRequests}</div>
            <div class="text-xl text-maintext font-semibold tabular-nums">{number(totals.requests)}</div>
        </div>
        <div class="rounded-md border border-darkborderc bg-darkbg/30 p-3">
            <div class="text-xs text-subtext">{language.usageInputTokens}</div>
            <div class="text-xl text-maintext font-semibold tabular-nums">{number(totals.promptTokens)}</div>
        </div>
        <div class="rounded-md border border-darkborderc bg-darkbg/30 p-3">
            <div class="text-xs text-subtext">{language.usageOutputTokens}</div>
            <div class="text-xl text-maintext font-semibold tabular-nums">{number(totals.completionTokens)}</div>
        </div>
        <div class="rounded-md border border-darkborderc bg-darkbg/30 p-3">
            <div class="text-xs text-subtext">{language.usageCachedTokens}</div>
            <div class="text-xl text-maintext font-semibold tabular-nums">
                {number(totals.cachedTokens + totals.cacheReadTokens)}
            </div>
        </div>
    </div>

    {#if loading}
        <div class="text-subtext text-sm">{language.systemLogsLoading}</div>
    {:else if loadError}
        <div class="text-danger text-sm">{language.systemLogsFailedLoad}: {loadError}</div>
    {:else}
        <div class="border border-darkborderc rounded-md bg-darkbg/30 p-3">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div class="text-sm font-medium text-maintext">{language.usageChartTitle}</div>
                <div class="flex flex-wrap items-center gap-3 text-xs text-subtext">
                    <span>
                        <span class="inline-block size-2 rounded-sm bg-palette-7 mr-1"
                        ></span>{language.usageInputTokens}
                    </span>
                    <span>
                        <span class="inline-block size-2 rounded-sm bg-palette-6 mr-1"
                        ></span>{language.usageCachedTokens}
                    </span>
                    <span>
                        <span class="inline-block size-2 rounded-sm bg-palette-3 mr-1"
                        ></span>{language.usageOutputTokens}
                    </span>
                    <span>
                        <span class="inline-block size-2 rounded-sm bg-palette-2 mr-1"
                        ></span>{language.usageReasoningTokens}
                    </span>
                    <span>
                        <span class="inline-block size-2 rounded-full bg-palette-1 mr-1"
                        ></span>{language.usageEstimatedCost}
                    </span>
                </div>
            </div>
            <HorizontalWheelScroller
                enabled={chartScrollable}
                className={chartScrollable ? 'overflow-x-auto pb-2 -mb-2' : 'overflow-x-hidden'}
                style="touch-action: pan-x pan-y pinch-zoom"
                role="region"
                aria-label={language.usageChartTitle}
            >
                <div
                    class="h-44 box-border px-4"
                    style:min-width={chartScrollable ? `${chartBuckets.length * 24}px` : '100%'}
                >
                    <div class="relative h-40">
                        <svg
                            class="absolute inset-0 z-10 size-full pointer-events-none overflow-visible"
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                        >
                            <polyline
                                points={chartCostPolyline}
                                fill="none"
                                class="stroke-palette-1"
                                stroke-width="1"
                                vector-effect="non-scaling-stroke"
                            />
                        </svg>
                        {#each chartCostPoints as point}
                            <span
                                class="absolute z-10 size-1.5 rounded-full bg-palette-1 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                                style:left={`${point.x}%`}
                                style:top={`${point.y}%`}
                            ></span>
                        {/each}
                        <div class="absolute inset-0 flex items-end">
                            {#each chartBuckets as bucket (bucket.key)}
                                {const effectiveCachedTokens = $derived(
                                    Math.min(bucket.cachedTokens, bucket.promptTokens),
                                )}
                                {const uncachedPromptTokens = $derived(
                                    Math.max(0, bucket.promptTokens - effectiveCachedTokens),
                                )}
                                {const effectiveReasoningTokens = $derived(
                                    Math.min(bucket.reasoningTokens, bucket.completionTokens),
                                )}
                                {const visibleCompletionTokens = $derived(
                                    Math.max(0, bucket.completionTokens - effectiveReasoningTokens),
                                )}
                                {const bucketTotal = $derived(bucket.promptTokens + bucket.completionTokens)}
                                <div class="h-full flex-1 min-w-0 flex items-end justify-center">
                                    <Tooltip delayDuration={200} className="tabular-nums">
                                        {#snippet trigger(props)}
                                            <div
                                                {...props}
                                                class="w-full h-full flex items-end justify-center cursor-help"
                                            >
                                                <div
                                                    class="w-full max-w-4 flex flex-col rounded-t-sm overflow-hidden"
                                                    style:height={chartMax > 0 && bucketTotal > 0
                                                        ? `${Math.max(3, (bucketTotal / chartMax) * 100)}%`
                                                        : '0%'}
                                                >
                                                    <div
                                                        class="w-full bg-palette-3"
                                                        style:height={bucketTotal > 0
                                                            ? `${(visibleCompletionTokens / bucketTotal) * 100}%`
                                                            : '0%'}
                                                    ></div>
                                                    <div
                                                        class="w-full bg-palette-2"
                                                        style:height={bucketTotal > 0
                                                            ? `${(effectiveReasoningTokens / bucketTotal) * 100}%`
                                                            : '0%'}
                                                    ></div>
                                                    <div
                                                        class="w-full bg-palette-7"
                                                        style:height={bucketTotal > 0
                                                            ? `${(uncachedPromptTokens / bucketTotal) * 100}%`
                                                            : '0%'}
                                                    ></div>
                                                    <div
                                                        class="w-full bg-palette-6"
                                                        style:height={bucketTotal > 0
                                                            ? `${(effectiveCachedTokens / bucketTotal) * 100}%`
                                                            : '0%'}
                                                    ></div>
                                                </div>
                                            </div>
                                        {/snippet}
                                        <div class="font-medium">{bucket.title}</div>
                                        <div>
                                            {language.usageInputTokens}: {number(bucket.promptTokens)}
                                            <span class="text-subtext">({number(effectiveCachedTokens)})</span>
                                        </div>
                                        <div>
                                            {language.usageOutputTokens}: {number(bucket.completionTokens)}
                                            <span class="text-subtext">({number(effectiveReasoningTokens)})</span>
                                        </div>
                                        <div>{language.usageEstimatedCost}: {formatCost(bucket.estimatedCostUsd)}</div>
                                    </Tooltip>
                                </div>
                            {/each}
                        </div>
                    </div>
                    <div class="h-4 flex">
                        {#each chartBuckets as bucket (bucket.key)}
                            <div
                                class="flex-1 min-w-0 text-[10px] leading-4 text-center whitespace-nowrap text-subtext tabular-nums"
                            >
                                {bucket.label}
                            </div>
                        {/each}
                    </div>
                </div>
            </HorizontalWheelScroller>
        </div>

        <SettingLayout variant="panel" className="!mb-0">
            <div class="flex items-center gap-2 mb-3">
                <div class="flex items-center gap-1 text-maintext font-medium">
                    <ListIcon size={16} />
                    <span>{language.usageEntries}</span>
                    <Help key="usageEntryTokens" />
                </div>
            </div>

            <SettingLayout variant="status" shownCount={displayedEntries.length} {totalCount} />

            {#if displayedEntries.length === 0}
                <div class="flex flex-col items-center justify-center text-center py-12 bg-darkbg/30">
                    <ChartNoAxesColumnIcon size={40} class="text-subtext mb-3 opacity-50" />
                    {#if entryQuery || (entries.length > 0 && rangeEntries.length === 0)}
                        <EmptyState />
                    {:else}
                        <EmptyState title={language.usageEmpty} description={language.usageEmptyDesc} />
                    {/if}
                </div>
            {:else}
                <SettingLayout variant="list">
                    {#each displayedEntries as entry (entry.jobId)}
                        <SettingLayout variant="item" className="gap-2">
                            <div class="flex flex-1 min-w-0 flex-col gap-1">
                                <div class="flex min-w-0 items-center gap-2">
                                    <span class="text-xs text-subtext tabular-nums shrink-0">
                                        {formatTime(entry.timestamp)}
                                    </span>
                                    <span class="flex min-w-0 flex-1 items-center gap-2">
                                        <span class="min-w-0 truncate text-sm font-medium text-maintext">
                                            {entry.model ?? entry.provider ?? language.usageUnknownModel}
                                        </span>
                                        {#if entry.provider && entry.model}
                                            <span class="hidden shrink-0 text-xs text-subtext sm:inline">
                                                {entry.provider}
                                            </span>
                                        {/if}
                                    </span>
                                </div>
                                <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtext tabular-nums">
                                    <span>
                                        {language.usageInputTokens}:
                                        <span class="text-maintext">{number(entry.promptTokens)}</span>
                                        (<span class="text-subtext/70">
                                            {number(
                                                (entry.cachedTokens ?? 0) + (entry.cacheReadTokens ?? 0),
                                            )}{#if entry.cacheCreationTokens}|{number(entry.cacheCreationTokens)}{/if}
                                        </span>)
                                    </span>
                                    <span>
                                        {language.usageOutputTokens}:
                                        <span class="text-maintext">{number(entry.completionTokens)}</span>
                                        (<span class="text-subtext/70">{number(entry.reasoningTokens)}</span>)
                                    </span>
                                </div>
                            </div>
                            {#if entry.estimatedCostUsd !== undefined && entry.estimatedCostUsd !== null}
                                <span class="shrink-0 whitespace-nowrap text-xs text-subtext tabular-nums">
                                    {language.usageEstimatedCost}:
                                    <span class="text-maintext">{formatCost(entry.estimatedCostUsd)}</span>
                                </span>
                            {/if}
                            {#snippet control()}<button
                                    class="shrink-0 p-1 text-subtext risu-interactive-danger transition-colors cursor-pointer"
                                    onclick={() => deleteEntry(entry)}
                                    aria-label={language.delete}
                                >
                                    <Trash2Icon size={18} />
                                </button>{/snippet}
                        </SettingLayout>
                    {/each}
                </SettingLayout>
            {/if}

            {#if hasMore}
                <div class="flex justify-center mt-3">
                    <Button variant="outline" size="sm" disabled={loadingMore} onclick={loadMoreUsage}>
                        {loadingMore ? language.systemLogsLoading : language.systemLogsLoadMore}
                    </Button>
                </div>
            {/if}
        </SettingLayout>
    {/if}
</div>
