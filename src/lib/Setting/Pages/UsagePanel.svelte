<script lang="ts">
  import { untrack } from 'svelte'
  import DatedLogList from './DatedLogList.svelte'
  import { formatDate, formatTimestamp, getHourClock, toDateTimeInput } from 'src/ts/util/dateTime'
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import Button from '../../UI/components/Button.svelte'
  import Input from '../../UI/components/Input.svelte'
  import DateTimeInput from '../../UI/components/DateTimeInput.svelte'
  import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import Tooltip from '../../UI/components/Tooltip.svelte'
  import * as DropdownMenu from 'src/lib/UI/components/dropdown-menu'
  import { Trash2Icon, ChartNoAxesColumnIcon, ListIcon } from '@lucide/svelte'
  import { alertConfirm, alertMd, notifyError } from 'src/ts/alert.svelte'
  import { forageStorage } from 'src/ts/globalApi.svelte'
  import { getSyncClientId } from 'src/ts/storage/nodeStorage'
  import { language, getCurrentLocale } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import { getModelsDevCatalog } from 'src/ts/preset/registry/remote'
  import { estimateModelsDevUsageCost, totalInputTokens } from 'src/ts/model/usagePricing'
  import HorizontalWheelScroller from '../../UI/components/HorizontalWheelScroller.svelte'

  type UsagePeriod = 'day' | 'week' | 'month' | 'custom'
  const LIST_LIMIT = 100
  const MAX_CHART_BUCKETS = 60

  interface UsageEntry {
    jobId: string
    timestamp: number
    provider?: string
    model?: string
    promptTokens?: number
    completionTokens?: number
    cachedTokens?: number
    cacheReadTokens?: number
    cacheCreationTokens?: number
    reasoningTokens?: number
    serviceTier?: string
    gatewayCost?: number
    estimatedCostUsd?: number
  }

  type UsageSummaryEntry = Omit<UsageEntry, 'jobId'>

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

  function startOfLocalDay(timestamp: number, daysAgo = 0): number {
    const date = new Date(timestamp)
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAgo).getTime()
  }

  function localDayOrdinal(timestamp: number): number {
    const date = new Date(timestamp)
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
  }
  const initialEnd = Date.now() + 60_000
  let rangeStart = $state(toDateTimeInput(startOfLocalDay(initialEnd, 6)))
  let rangeEnd = $state(toDateTimeInput(initialEnd))

  function setPeriod(next: Exclude<UsagePeriod, 'custom'>) {
    const end = Date.now() + 60_000
    const start = next === 'day' ? end - 86_400_000 : startOfLocalDay(end, next === 'week' ? 6 : 29)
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
  const totals = $derived.by(() => {
    const result = {
      requests: summaryEntries.length,
      promptTokens: 0,
      completionTokens: 0,
      cacheReadTokens: 0,
    }
    for (const entry of summaryEntries) {
      result.promptTokens += entry.promptTokens ?? 0
      result.completionTokens += entry.completionTokens ?? 0
      result.cacheReadTokens += cacheReadCount(entry)
    }
    return result
  })
  const hourly = $derived(range.end - range.start <= 2 * 86_400_000)
  const chartBuckets = $derived.by(() => {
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
        label: showLabel ? (hourly ? getHourClock().format(date) : formatDate(date).slice(5)) : '',
        title: hourly
          ? formatTimestamp(date.getTime())
          : daysPerBucket === 1
            ? formatDate(date)
            : `${formatDate(date)} – ${formatDate(bucketEnd)}`,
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
      buckets[index].cachedTokens += cacheReadCount(entry)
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
      const x = ((index + 0.5) / chartBuckets.length) * 100
      const y = chartMax > 0 ? 100 - ((bucket.estimatedCostUsd * 100_000) / chartMax) * 100 : 100
      return { x, y }
    }),
  )
  const chartCostPolyline = $derived(chartCostPoints.map(point => `${point.x},${point.y}`).join(' '))

  function number(value?: number): string {
    return (value ?? 0).toLocaleString(getCurrentLocale())
  }

  // Every locale uses K/M here so narrow rows stay short; the row menu shows exact counts.
  const compactFormat = new Intl.NumberFormat('en', { notation: 'compact' })
  const compact = (value = 0) => compactFormat.format(value)

  const cacheReadCount = (entry: UsageSummaryEntry) =>
    Math.min(entry.promptTokens ?? 0, (entry.cachedTokens ?? 0) + (entry.cacheReadTokens ?? 0))

  const cacheHitRate = (cacheRead: number, prompt = 0) => (prompt ? Math.round((cacheRead / prompt) * 100) : undefined)
  const formatRate = (rate?: number) => (rate === undefined ? '—' : `${rate}%`)

  function cacheHitColor(rate?: number): string {
    if (rate === undefined) return 'text-maintext'
    if (rate >= 70) return 'text-success'
    return rate >= 30 ? 'text-warning' : 'text-danger'
  }

  const summaryCards = $derived([
    [language.usageRequestCount, number(totals.requests)],
    [language.usageCacheHit, formatRate(cacheHitRate(totals.cacheReadTokens, totals.promptTokens))],
    [language.usageInputTokens, number(totals.promptTokens)],
    [language.usageOutputTokens, number(totals.completionTokens)],
  ])

  function entryDetails(entry: UsageEntry): [label: string, count: number | undefined][] {
    return [
      [language.usageInputTokens, entry.promptTokens],
      [language.usageCacheRead, cacheReadCount(entry)],
      [language.usageCacheCreation, entry.cacheCreationTokens],
      [language.usageOutputTokens, entry.completionTokens],
      [language.usageReasoningTokens, entry.reasoningTokens],
    ]
  }

  function formatCost(value?: number, trimZeros = true): string {
    if (value === undefined) return '—'
    const roundedUp = Math.ceil(value * 1_000) / 1_000
    const fixed = roundedUp.toFixed(3)
    return `$${trimZeros ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed}`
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

  function normalizeEntry<T extends UsageSummaryEntry>(
    raw: T,
    catalog: Awaited<ReturnType<typeof getModelsDevCatalog>>,
  ): T {
    const entry = { ...raw, promptTokens: totalInputTokens(raw) }
    return { ...entry, estimatedCostUsd: estimateModelsDevUsageCost(catalog, entry) }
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
      entries = page.entries.map(entry => normalizeEntry(entry, catalog))
      if (summary) {
        summaryRangeKey = rangeKey
        summaryEntries = summary.map(entry => normalizeEntry(entry, catalog))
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
        .map(entry => normalizeEntry(entry, catalog))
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

{#snippet stat(label: string, value: string, wideValue = value, color = 'text-maintext')}
  <span class="row-start-2 flex justify-between gap-1 @2xl:row-start-1">
    <span>{label}</span>
    <span class="{color} @2xl:hidden">{value}</span>
    <span class="hidden {color} @2xl:inline">{wideValue}</span>
  </span>
{/snippet}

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
    {#each summaryCards as [label, value] (label)}
      <div class="rounded-md border border-darkborderc bg-darkbg/30 p-3">
        <div class="text-xs text-subtext">{label}</div>
        <div class="text-xl text-maintext font-semibold tabular-nums">{value}</div>
      </div>
    {/each}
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
            <span class="inline-block size-2 rounded-sm bg-palette-7 mr-1"></span>{language.usageInputTokens}
          </span>
          <span>
            <span class="inline-block size-2 rounded-sm bg-palette-6 mr-1"></span>{language.usageCachedTokens}
          </span>
          <span>
            <span class="inline-block size-2 rounded-sm bg-palette-3 mr-1"></span>{language.usageOutputTokens}
          </span>
          <span>
            <span class="inline-block size-2 rounded-sm bg-palette-2 mr-1"></span>{language.usageReasoningTokens}
          </span>
          <span>
            <span class="inline-block size-2 rounded-full bg-palette-1 mr-1"></span>{language.usageEstimatedCost}
          </span>
        </div>
      </div>
      <HorizontalWheelScroller
        className="overflow-x-auto pb-2 -mb-2"
        style="touch-action: pan-x pan-y pinch-zoom"
        role="region"
        aria-label={language.usageChartTitle}
        {@attach (node: HTMLElement) => {
          node.scrollLeft = node.scrollWidth
        }}
      >
        <!-- 20px per bucket keeps a gap between the 16px bars; narrow screens scroll. -->
        <div class="box-content px-4" style:min-width={`${chartBuckets.length * 20}px`}>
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
            {#each chartCostPoints as point (point.x)}
              <span
                class="absolute z-10 size-1.5 rounded-full bg-palette-1 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                style:left={`${point.x}%`}
                style:top={`${point.y}%`}
              ></span>
            {/each}
            <div class="absolute inset-0 flex items-end">
              {#each chartBuckets as bucket (bucket.key)}
                {const uncachedPromptTokens = $derived(bucket.promptTokens - bucket.cachedTokens)}
                {const effectiveReasoningTokens = $derived(Math.min(bucket.reasoningTokens, bucket.completionTokens))}
                {const visibleCompletionTokens = $derived(
                  Math.max(0, bucket.completionTokens - effectiveReasoningTokens),
                )}
                {const bucketTotal = $derived(bucket.promptTokens + bucket.completionTokens)}
                <Tooltip delayDuration={200} className="tabular-nums">
                  {#snippet trigger(props)}
                    <div {...props} class="h-full flex-1 min-w-0 flex items-end justify-center cursor-help">
                      <div
                        class="w-full max-w-4 flex flex-col rounded-t-sm overflow-hidden"
                        style:height={chartMax > 0 && bucketTotal > 0
                          ? `${Math.max(3, (bucketTotal / chartMax) * 100)}%`
                          : '0%'}
                      >
                        <div
                          class="w-full bg-palette-3"
                          style:height={bucketTotal > 0 ? `${(visibleCompletionTokens / bucketTotal) * 100}%` : '0%'}
                        ></div>
                        <div
                          class="w-full bg-palette-2"
                          style:height={bucketTotal > 0 ? `${(effectiveReasoningTokens / bucketTotal) * 100}%` : '0%'}
                        ></div>
                        <div
                          class="w-full bg-palette-7"
                          style:height={bucketTotal > 0 ? `${(uncachedPromptTokens / bucketTotal) * 100}%` : '0%'}
                        ></div>
                        <div
                          class="w-full bg-palette-6"
                          style:height={bucketTotal > 0 ? `${(bucket.cachedTokens / bucketTotal) * 100}%` : '0%'}
                        ></div>
                      </div>
                    </div>
                  {/snippet}
                  <div class="font-medium">{bucket.title}</div>
                  <div>
                    {language.usageInputTokens}: {number(bucket.promptTokens)}
                    <span class="text-subtext">({number(bucket.cachedTokens)})</span>
                  </div>
                  <div>
                    {language.usageOutputTokens}: {number(bucket.completionTokens)}
                    <span class="text-subtext">({number(effectiveReasoningTokens)})</span>
                  </div>
                  <div>{language.usageEstimatedCost}: {formatCost(bucket.estimatedCostUsd)}</div>
                </Tooltip>
              {/each}
            </div>
          </div>
          <div class="h-4 flex">
            {#each chartBuckets as bucket (bucket.key)}
              <div class="flex-1 min-w-0 text-[10px] leading-4 text-center whitespace-nowrap text-subtext tabular-nums">
                {bucket.label}
              </div>
            {/each}
          </div>
        </div>
      </HorizontalWheelScroller>
    </div>

    <div>
      <h3 class="mb-1 flex items-center gap-1 font-medium text-maintext">
        <ListIcon size={16} />
        {language.usageEntries}
      </h3>
      <SettingLayout variant="status" shownCount={rangeEntries.length} {totalCount} />

      {#if rangeEntries.length === 0}
        <div
          class="flex flex-col items-center justify-center text-center py-12 border border-darkborderc rounded-md bg-darkbg/30"
        >
          <ChartNoAxesColumnIcon size={40} class="text-subtext mb-3 opacity-50" />
          {#if entryQuery || entries.length > 0}
            <EmptyState />
          {:else}
            <EmptyState title={language.usageEmpty} description={language.usageEmptyDesc} />
          {/if}
        </div>
      {:else}
        <!-- Rows share these columns through subgrid: two lines when narrow, one when wide. -->
        <DatedLogList
          entries={rangeEntries}
          key="jobId"
          className="grid! grid-cols-[repeat(4,auto)] justify-between gap-x-1.5 @2xl:grid-cols-[auto_minmax(0,1fr)_repeat(4,auto)] @2xl:gap-x-5"
        >
          {#snippet row(entry, time)}
            {const hitRate = $derived(cacheHitRate(cacheReadCount(entry), entry.promptTokens))}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger
                class="col-span-full grid grid-cols-subgrid items-baseline gap-y-1 px-3 py-2 text-left text-xs whitespace-nowrap text-subtext tabular-nums risu-interactive-surface focus-visible:bg-selected/30 @max-xs:text-[11px]"
              >
                <span class="row-start-2 @2xl:row-start-1">{time}</span>
                <!-- w-0 keeps a long name from widening the columns it spans. -->
                <span class="col-span-3 row-start-1 flex w-0 min-w-full items-baseline gap-2 @2xl:col-span-1">
                  <span class="truncate text-sm font-medium text-maintext">
                    {entry.model ?? entry.provider ?? language.usageUnknownModel}
                  </span>
                  {#if entry.provider && entry.model}
                    <span class="hidden shrink-0 @2xl:inline">{entry.provider}</span>
                  {/if}
                </span>
                {@render stat(language.usageCache, formatRate(hitRate), undefined, cacheHitColor(hitRate))}
                {@render stat(language.usageInput, compact(entry.promptTokens), number(entry.promptTokens))}
                {@render stat(language.usageOutput, compact(entry.completionTokens), number(entry.completionTokens))}
                <span class="row-start-1 text-right text-maintext">
                  {formatCost(entry.estimatedCostUsd, false)}
                </span>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" class="w-56">
                <div class="flex flex-col gap-2 px-2 py-1.5 text-xs text-subtext tabular-nums">
                  <div class="wrap-anywhere">
                    {#if entry.model}<div class="text-sm font-medium text-maintext">{entry.model}</div>{/if}
                    {#if entry.provider}<div>{entry.provider}</div>{/if}
                    <div>{formatTimestamp(entry.timestamp)}</div>
                  </div>
                  <dl id="usage-details-{entry.jobId}" class="m-0 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
                    {#each entryDetails(entry) as [label, count] (label)}
                      <dt>{label}</dt>
                      <dd class="m-0 text-right text-maintext">{number(count)}</dd>
                    {/each}
                  </dl>
                </div>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  aria-describedby="usage-details-{entry.jobId}"
                  variant="destructive"
                  onSelect={() => deleteEntry(entry)}
                >
                  <Trash2Icon />
                  {language.delete}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/snippet}
        </DatedLogList>
      {/if}

      {#if hasMore}
        <div class="flex justify-center mt-3">
          <Button variant="outline" size="sm" disabled={loadingMore} onclick={loadMoreUsage}>
            {loadingMore ? language.systemLogsLoading : language.systemLogsLoadMore}
          </Button>
        </div>
      {/if}
    </div>
  {/if}
</div>
