<script lang="ts">
  import type { Snippet } from 'svelte'
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
  import {
    ActivityIcon,
    BracesIcon,
    Clock3Icon,
    FileTextIcon,
    GaugeIcon,
    InfoIcon,
    RefreshCwIcon,
    ScrollTextIcon,
  } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { formatTimestamp } from 'src/ts/util/dateTime'
  import RequestLogDetail from 'src/lib/UI/RequestLogDetail.svelte'
  import SettingTabs from '../UI/components/SettingTabs.svelte'
  import Alert from '../UI/components/Alert.svelte'
  import Badge from '../UI/components/Badge.svelte'
  import Button from '../UI/components/Button.svelte'
  import Dialog from '../UI/components/Dialog.svelte'
  import SegmentedBar from '../UI/components/SegmentedBar.svelte'
  import Tooltip from '../UI/components/Tooltip.svelte'
  import { requestDiagnosticsTabs, type AlertGenerationInfo, type RequestDiagnosticsTab } from 'src/ts/alert.svelte'
  import { aiLawApplies, getFetchData } from 'src/ts/globalApi.svelte'
  import { forageStorage } from 'src/ts/storage/client'
  import { resolveRequestDiagnosticContext } from 'src/ts/requestDiagnostics'
  import { DBState, selIdState } from 'src/ts/stores.svelte'
  import type { FetchLog } from 'src/ts/requestLogStore'
  import { tokenize } from 'src/ts/tokenizer'
  let {
    open = $bindable(false),
    info,
    onOpenChange,
  }: { open?: boolean; info: AlertGenerationInfo | null; onOpenChange?: (open: boolean) => void } = $props()
  let selectedTab = $state<RequestDiagnosticsTab>(requestDiagnosticsTabs.overview)
  let requestLog = $state<FetchLog | null>(null)
  let requestLogLoading = $state(false)
  let requestLogError = $state<string | null>(null)
  let loadedRequestKey = $state('')
  let loadRevision = 0
  let wasOpen = false
  const tabs = $derived([
    { label: language.requestDiagnostics.overview, value: requestDiagnosticsTabs.overview },
    { label: language.requestDiagnostics.prompt, value: requestDiagnosticsTabs.prompt },
    { label: language.requestDiagnostics.requestLog, value: requestDiagnosticsTabs.requestLog },
  ])
  const message = $derived.by(() => {
    if (!info || info.idx < 0) return undefined
    const character = DBState.db.characters?.[selIdState.selId]
    return character?.chats?.[getChatPage(character)]?.message?.[info.idx]
  })
  const diagnosticContext = $derived(resolveRequestDiagnosticContext(message, info?.genInfo))
  const generationInfo = $derived(diagnosticContext.generationInfo)
  const promptInfo = $derived(diagnosticContext.promptInfo)
  const requestKey = $derived(diagnosticContext.requestKey)
  const inputTokens = $derived(Math.max(0, generationInfo.inputTokens ?? 0))
  const maxContext = $derived(Math.max(0, generationInfo.maxContext ?? 0))
  const remainingTokens = $derived(Math.max(0, maxContext - inputTokens))
  const contextSize = $derived(
    `${generationInfo.inputTokens?.toLocaleString() ?? '?'}/${generationInfo.maxContext?.toLocaleString() ?? '?'}`,
  )
  const inputSegments = $derived.by(() => {
    const parts = generationInfo.tokenBreakdown
    if (!parts) return [{ label: language.inputTokens, color: 'bg-primary', size: inputTokens }]
    return [
      { label: language.requestDiagnostics.prompt, color: 'bg-palette-6', size: parts.prompt ?? 0 },
      { label: language.persona, color: 'bg-palette-7', size: parts.persona ?? 0 },
      { label: language.formating.description, color: 'bg-palette-1', size: parts.description ?? 0 },
      { label: language.formating.lorebook, color: 'bg-palette-2', size: parts.lorebook ?? 0 },
      { label: language.formating.memory, color: 'bg-palette-4', size: parts.memory ?? 0 },
      { label: language.Chat, color: 'bg-palette-5', size: parts.chat ?? 0 },
      {
        label: language.others,
        color: 'bg-palette-8',
        size: (parts.other ?? 0) + (parts.authorNote ?? 0) + (parts.postEverything ?? 0),
      },
    ].filter(segment => segment.size > 0)
  })
  const timingDetails = $derived([
    { label: language.requestDiagnostics.promptPreparation, duration: generationInfo.stageTiming?.stage1 ?? 0 },
    { label: language.requestDiagnostics.memoryProcessing, duration: generationInfo.stageTiming?.stage2 ?? 0 },
    { label: language.requestDiagnostics.responseGeneration, duration: generationInfo.stageTiming?.stage3 ?? 0 },
    { label: language.requestDiagnostics.finalization, duration: generationInfo.stageTiming?.stage4 ?? 0 },
  ])
  const totalTiming = $derived(timingDetails.reduce((sum, stage) => sum + stage.duration, 0))

  function formatBytes(value: string | undefined): string {
    const bytes = new TextEncoder().encode(value ?? '').byteLength
    return `${bytes.toLocaleString()} Byte`
  }

  function formatShortTokens(tokens: number): string {
    if (tokens < 10_000) return tokens.toLocaleString()
    return `${(tokens / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k`
  }

  function formatTokens(tokens: number): string {
    const share = maxContext > 0 ? ` (${((tokens / maxContext) * 100).toFixed(1)}%)` : ''
    return `${tokens.toLocaleString()} ${language.tokens}${share}`
  }

  function formatDuration(milliseconds: number): string {
    const seconds = milliseconds / 1000
    // 9.95 rounds to 10.0.
    return `${seconds.toFixed(seconds < 9.95 ? 1 : 0)}s`
  }

  async function loadOutputUsage(key: string) {
    const response = await fetch(`/api/logs/usage/output/${encodeURIComponent(key)}`, {
      headers: { 'risu-auth': await forageStorage.createAuth() },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return (await response.json()).content as { completionTokens: number | null; reasoningTokens: number | null }
  }

  async function loadRequestLog(force = false) {
    if (!requestKey) {
      loadRevision += 1
      requestLog = null
      requestLogError = null
      requestLogLoading = false
      loadedRequestKey = ''
      return
    }
    if (!force && loadedRequestKey === requestKey) return
    const revision = ++loadRevision
    const key = requestKey
    requestLogLoading = true
    requestLogError = null
    requestLog = null
    try {
      const result = await getFetchData(key)
      if (revision !== loadRevision) return
      requestLog = result
      loadedRequestKey = key
    } catch (error) {
      if (revision !== loadRevision) return
      requestLogError = error instanceof Error ? error.message : String(error)
      loadedRequestKey = key
    } finally {
      if (revision === loadRevision) requestLogLoading = false
    }
  }
  $effect(() => {
    if (open && selectedTab === requestDiagnosticsTabs.requestLog) void loadRequestLog()
  })
  $effect(() => {
    if (open && !wasOpen) {
      selectedTab = info?.initialTab ?? requestDiagnosticsTabs.overview
    } else if (!open) {
      selectedTab = requestDiagnosticsTabs.overview
      loadRevision += 1
      requestLog = null
      requestLogError = null
      requestLogLoading = false
      loadedRequestKey = ''
    }
    wasOpen = open
  })
</script>

{#snippet metadataRow(label: string, value: string | Snippet)}
  <div class="flex items-start justify-between gap-4 px-3 py-1.5 text-sm">
    <dt class="shrink-0 text-subtext">{label}</dt>
    <dd class="m-0 min-w-0 break-all text-right font-mono text-maintext">
      {#if typeof value === 'string'}{value}{:else}{@render value()}{/if}
    </dd>
  </div>
{/snippet}

{#snippet outputTokens()}
  {#if open && requestKey}
    {#await loadOutputUsage(requestKey)}…{:then usage}
      {usage.completionTokens?.toLocaleString() ?? '—'}
      {#if usage.reasoningTokens}
        <span class="text-subtext">({language.usageReasoningTokens} {usage.reasoningTokens.toLocaleString()})</span>
      {/if}
    {:catch}—{/await}
  {:else}—{/if}
{/snippet}

{#snippet contentTokens()}
  {#if message}
    {#await tokenize(message.data)}…{:then count}{count.toLocaleString()}{:catch}—{/await}
  {:else}—{/if}
{/snippet}

{#snippet legendItem(label: string, swatch: string, tokens: number)}
  <span class="inline-flex items-center gap-1">
    <span class="size-2 shrink-0 rounded-sm {swatch}"></span>
    <span>{label}</span>
    <span class="text-maintext">{formatShortTokens(tokens)}</span>
  </span>
{/snippet}

<Dialog bind:open size="xl" contentClass="overflow-hidden" bodyClass="flex min-h-0 flex-col" {onOpenChange}>
  {#snippet title()}
    {language.requestDiagnostics.title}
  {/snippet}

  <SettingTabs {tabs} bind:selected={selectedTab} className="mb-3 shrink-0" />

  <div class="min-h-0 overflow-y-auto pb-1 pr-1">
    {#if selectedTab === requestDiagnosticsTabs.overview}
      <div class="flex flex-col gap-4">
        <section>
          <h2 class="mb-2 mt-0 flex items-center gap-2 text-sm font-semibold text-maintext">
            <InfoIcon size={16} />
            {language.requestDiagnostics.metadata}
          </h2>
          <dl class="m-0 overflow-hidden rounded-md border border-darkborderc bg-lightbg/30 py-0.5">
            {@render metadataRow(language.requestDiagnostics.messageIndex, String(info?.idx ?? '—'))}
            {@render metadataRow(language.requestDiagnostics.requestId, requestKey || '—')}
            {@render metadataRow(
              language.requestDiagnostics.createdAt,
              diagnosticContext.time ? formatTimestamp(diagnosticContext.time) : '—',
            )}
            {@render metadataRow(language.requestDiagnostics.model, generationInfo.model ?? '—')}
            {@render metadataRow(language.usageOutputTokens, outputTokens)}
            {@render metadataRow(language.requestDiagnostics.contentTokens, contentTokens)}
            {@render metadataRow(language.requestDiagnostics.size, formatBytes(message?.data))}
          </dl>
        </section>

        <section>
          <div class="mb-3 flex items-center justify-between gap-3">
            <h2 class="m-0 flex items-center gap-2 text-sm font-semibold text-maintext">
              <GaugeIcon size={16} />
              {language.requestDiagnostics.contextUsage}
            </h2>
            <span class="inline-flex shrink-0 gap-1 text-xs tabular-nums text-subtext">
              <span class="hidden sm:inline">{language.requestDiagnostics.contextSize}</span>
              <span>{contextSize}</span>
            </span>
          </div>
          <SegmentedBar
            segments={inputSegments}
            total={Math.max(1, maxContext, inputTokens)}
            format={formatTokens}
            ariaLabel={language.requestDiagnostics.contextUsage}
          />
          <div class="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-subtext">
            {#each inputSegments as segment (segment.color)}
              {@render legendItem(segment.label, segment.color, segment.size)}
            {/each}
            {#if maxContext}
              {@render legendItem(
                language.requestDiagnostics.availableContext,
                'border border-darkborderc bg-lightbg',
                remainingTokens,
              )}
            {/if}
          </div>
        </section>

        <Alert variant="info">
          {#snippet icon()}<InfoIcon />{/snippet}
          {language.tokenWarning}
        </Alert>

        {#if totalTiming > 0}
          <section>
            <div class="mb-3 flex items-center justify-between gap-3">
              <h2 class="m-0 flex items-center gap-2 text-sm font-semibold text-maintext">
                <Clock3Icon size={16} />{language.requestDiagnostics.timing}
              </h2>
              <span class="text-xs tabular-nums text-subtext">{formatDuration(totalTiming)}</span>
            </div>
            <div class="grid grid-cols-4 gap-1.5 sm:gap-2">
              {#each timingDetails as stage}
                <div class="rounded-md border border-darkborderc bg-lightbg/30 px-1 py-2 text-center sm:p-3">
                  <div class="text-xs text-subtext">{stage.label}</div>
                  <div class="mt-1 font-mono text-maintext">{formatDuration(stage.duration)}</div>
                </div>
              {/each}
            </div>
          </section>
        {/if}
      </div>
    {:else if selectedTab === requestDiagnosticsTabs.requestLog}
      {#if requestLogLoading}
        <div class="flex min-h-64 items-center justify-center gap-2 text-sm text-subtext">
          <RefreshCwIcon size={16} class="animate-spin" />
          {language.systemLogsLoading}
        </div>
      {:else if requestLogError}
        <Alert variant="destructive">
          {#snippet icon()}<ActivityIcon />{/snippet}
          {#snippet title()}{language.requestDiagnostics.requestLogLoadFailed}{/snippet}
          {#snippet action()}<Button variant="outline" size="sm" onclick={() => loadRequestLog(true)}>
              <RefreshCwIcon />{language.requestDiagnostics.retry}
            </Button>{/snippet}
          {requestLogError}
        </Alert>
      {:else if requestLog}
        <RequestLogDetail log={requestLog} />
      {:else}
        <div
          class="flex min-h-64 flex-col items-center justify-center rounded-md border border-dashed border-darkborderc bg-lightbg/20 px-6 text-center"
        >
          <ScrollTextIcon size={40} class="mb-3 text-subtext opacity-60" />
          <EmptyState
            title={language.requestDiagnostics.noRequestLog}
            description={language.requestDiagnostics.noRequestLogDesc}
            className="max-w-md"
          />
        </div>
      {/if}
    {:else if selectedTab === requestDiagnosticsTabs.prompt}
      {#if !promptInfo || Object.keys(promptInfo).length === 0}
        <div
          class="flex min-h-64 flex-col items-center justify-center rounded-md border border-dashed border-darkborderc bg-lightbg/20 px-6 text-center"
        >
          <FileTextIcon size={40} class="mb-3 text-subtext opacity-60" />
          <EmptyState title={language.promptInfoEmptyMessage} description="" />
        </div>
      {:else}
        <div class="flex flex-col gap-4">
          <h2 class="m-0 flex items-start gap-2 text-sm font-semibold text-maintext">
            <FileTextIcon size={16} class="mt-0.5 shrink-0" />
            <span class="min-w-0 wrap-anywhere">{promptInfo.promptName || '—'}</span>
          </h2>

          <section>
            <h2 class="mb-2 mt-0 flex items-center gap-2 text-sm font-semibold text-maintext">
              <BracesIcon size={16} />{language.requestDiagnostics.customToggles}
            </h2>
            {#if (promptInfo.promptToggles?.length ?? 0) === 0}
              <div class="rounded-md border border-darkborderc bg-lightbg/30 p-4 text-sm text-subtext">
                {language.promptInfoEmptyToggle}
              </div>
            {:else}
              <div class="flex flex-wrap gap-2 rounded-md border border-darkborderc bg-lightbg/30 p-3">
                {#each promptInfo.promptToggles ?? [] as toggle}
                  <Tooltip overflowOnly>
                    {#snippet trigger(props)}
                      <Badge
                        {...props}
                        variant="secondary"
                        size="md"
                        className="inline-block max-w-full truncate sm:max-w-[calc(50%-0.25rem)]"
                      >
                        <span class="mr-3 text-maintext">{toggle.key}</span><span>{toggle.value}</span>
                      </Badge>
                    {/snippet}
                    <div class="font-medium">{toggle.key}</div>
                    <div class="whitespace-pre-wrap text-subtext">{toggle.value}</div>
                  </Tooltip>
                {/each}
              </div>
            {/if}
          </section>
        </div>
      {/if}
    {/if}

    {#if aiLawApplies()}
      <div class="mt-4 text-sm italic text-subtext">{language.generatedByAIDisclaimer}</div>
    {/if}
  </div>
</Dialog>
