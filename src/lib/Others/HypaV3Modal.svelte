<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity'
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { onDestroy, tick, untrack } from 'svelte'
  import type { SerializableSummary } from 'src/ts/process/memory/hypav3Data'
  import { summarize } from 'src/ts/process/memory/hypav3Summarize'
  import { alertNormalWait, notifyWarning } from 'src/ts/alert.svelte'
  import { overlayState } from 'src/ts/stores.svelte'
  import { language } from 'src/lang'
  import { alertConfirmTwice, shouldShowSummary, isGuidLike, getCategoriesWithUnclassified } from './HypaV3Modal/utils'
  import ModalHeader from './HypaV3Modal/modal-header.svelte'
  import ModalSummaryItem from './HypaV3Modal/modal-summary-item.svelte'
  import NextSummarizationTarget from './HypaV3Modal/next-summarization-target.svelte'
  import CategoryManagerModal from './HypaV3Modal/category-manager-modal.svelte'
  import SummaryResult from './HypaV3Modal/summary-result.svelte'
  import ManualSummaryPanel from './HypaV3Modal/manual-summary-panel.svelte'
  import ModalSearch from './HypaV3Modal/modal-search.svelte'
  import Dialog from '../UI/components/Dialog.svelte'
  import type {
    SummaryItemState,
    ExpandedMessageState,
    SearchState,
    SearchResult,
    SummaryResultState,
    FilterState,
  } from './HypaV3Modal/types'
  import type { OpenAIChat } from 'src/ts/process/index.svelte'
  import Input from '../UI/components/Input.svelte'
  import Button from '../UI/components/Button.svelte'
  const hypaV3Data = $derived(getCurrentChat().hypaV3Data)
  let categories = $derived(getCategoriesWithUnclassified(hypaV3Data.categories))
  const summaryItemStateMap = new WeakMap<SerializableSummary, SummaryItemState>()
  let expandedMessageState = $state<ExpandedMessageState>(null)
  let searchState = $state<SearchState>(null)
  let filterSelected = $state(false)
  let resummaryState = $state<SummaryResultState | null>(null)
  let manualSummaryMode = $state(false)
  let manualPanel = $state<ReturnType<typeof ManualSummaryPanel>>()
  let resummaryMode = $state(false)
  let resummarySearch = $state('')
  let categoryManagerOpen = $state(false)
  const selectedSummaries = new SvelteSet<number>()
  const filterState = $state<FilterState>({
    showImportantOnly: false,
    selectedCategoryFilter: 'all',
  })
  const collapsedSummaries = new SvelteSet<number>()
  const summaryAbortController = new AbortController()
  onDestroy(() => {
    summaryAbortController.abort()
    overlayState.hypaV3ModalOpen = false
    overlayState.manualSummaryRange = null
  })

  function collapseAllSummaries() {
    collapsedSummaries.clear()
    hypaV3Data.summaries.forEach((_, index) => collapsedSummaries.add(index))
  }

  // Browsing a chat must not create empty memory data or mark it as edited.
  let initialized = false
  $effect.pre(() => {
    if (!initialized && !overlayState.hypaV3ModalOpen) return
    initialized = true
    void hypaV3Data?.summaries?.length
    void filterSelected
    void filterState.showImportantOnly
    void filterState.selectedCategoryFilter
    untrack(() => {
      getCurrentChat().hypaV3Data ??= { summaries: [] }
      expandedMessageState = null
      searchState = null
      collapseAllSummaries()
    })
  })
  $effect(() => {
    if (overlayState.hypaV3ModalOpen) {
      const currentImportantCount = untrack(() => hypaV3Data.summaries.filter(s => s.isImportant).length)
      if (currentImportantCount > 0) {
        filterState.selectedCategoryFilter = 'all'
        filterState.showImportantOnly = true
      } else {
        filterState.selectedCategoryFilter = ''
        filterState.showImportantOnly = false
      }
    }
  })

  $effect(() => {
    const range = overlayState.manualSummaryRange
    if (!range || !manualPanel) return
    overlayState.manualSummaryRange = null
    if (resummaryMode || !manualPanel.selectRange(range.start, range.end)) {
      notifyWarning(language.assistant.summaryBusy)
      return
    }
    if (!manualSummaryMode) handleToggleManualSummaryMode()
  })

  function handleToggleSummarySelection(summaryIndex: number) {
    if (!selectedSummaries.delete(summaryIndex)) selectedSummaries.add(summaryIndex)
  }

  function resetResummary() {
    resummarySearch = ''
    selectedSummaries.clear()
    resummaryState = null
  }

  function handleToggleManualSummaryMode() {
    manualSummaryMode = !manualSummaryMode
    resummaryMode = false
    searchState = null
    resetResummary()
  }

  function handleToggleResummaryMode() {
    resummaryMode = !resummaryMode
    manualSummaryMode = false
    searchState = null
    resetResummary()
  }

  function performSearch(backward: boolean) {
    const { query } = searchState
    if (!query.trim()) return
    // Summaries may have been edited or filtered out since the last move.
    searchState.results = findAllMatches(query)
    if (searchState.results.length > 0) void navigateToSearchResult(getNextSearchResult(backward))
  }

  function findAllMatches(query: string): SearchResult[] {
    const results: SearchResult[] = []
    const lowerQuery = query.toLowerCase()
    hypaV3Data.summaries.forEach((summary, summaryIndex) => {
      if (!isSummaryVisible(summaryIndex)) return
      const summaryText = summary.text.toLowerCase()
      let index = 0
      while ((index = summaryText.indexOf(lowerQuery, index)) !== -1) {
        results.push({
          type: 'summary',
          summaryIndex,
          start: index,
          end: index + query.length,
        })
        index += query.length
      }
      if (isGuidLike(query)) {
        summary.chatMemos.forEach((chatMemo, memoIndex) => {
          if (chatMemo?.toLowerCase().includes(lowerQuery)) {
            results.push({ type: 'chatmemo', summaryIndex, memoIndex })
          }
        })
      }
    })
    return results
  }

  async function runResummary(selectedIndices: number[], failureLabel: string) {
    const summaries = selectedIndices.map(index => hypaV3Data.summaries[index])
    const oaiMessages = summaries.map(({ text }): OpenAIChat => ({ role: 'user', content: text }))
    resummaryState = {
      isProcessing: true,
      result: null,
      selectedIndices,
      mergedChatMemos: [...new Set(summaries.flatMap(summary => summary.chatMemos))],
      isTranslating: false,
      translation: null,
    }
    const pending = resummaryState
    try {
      const result = await summarize(oaiMessages, true, {
        signal: summaryAbortController.signal,
        onRequestStatusActivate: reopenModalFromRequestStatus,
      })
      if (resummaryState === pending) resummaryState = { ...pending, isProcessing: false, result }
    } catch (error) {
      if (summaryAbortController.signal.aborted || resummaryState !== pending) return
      console.error(`${failureLabel}:`, error)
      resummaryState = null
      await alertNormalWait(`${failureLabel}: ${error.message || error}`)
    }
  }

  function applyResummary() {
    const { result, selectedIndices, mergedChatMemos } = resummaryState
    const [first, ...merged] = selectedIndices
    Object.assign(hypaV3Data.summaries[first], { text: result, chatMemos: mergedChatMemos })
    for (const index of merged.toReversed()) hypaV3Data.summaries.splice(index, 1)
    delete hypaV3Data.metrics
    collapseAllSummaries()
    resetResummary()
    resummaryMode = false
  }

  async function handleResetData() {
    if (
      await alertConfirmTwice(language.hypaV3Modal.resetConfirmMessage, language.hypaV3Modal.resetConfirmSecondMessage)
    ) {
      getCurrentChat().hypaV3Data = {
        summaries: [],
      }
    }
  }

  function handleToggleCollapse(summaryIndex: number) {
    if (!collapsedSummaries.delete(summaryIndex)) collapsedSummaries.add(summaryIndex)
  }

  function getNextSearchResult(backward: boolean): SearchResult {
    let nextIndex: number
    if (searchState.requestedSearchFromIndex !== -1) {
      const fromSummaryIndex = searchState.requestedSearchFromIndex
      nextIndex = backward
        ? searchState.results.findLastIndex(r => r.summaryIndex <= fromSummaryIndex)
        : searchState.results.findIndex(r => r.summaryIndex >= fromSummaryIndex)
      if (nextIndex === -1) nextIndex = backward ? searchState.results.length - 1 : 0
      searchState.requestedSearchFromIndex = -1
    } else {
      const { currentResultIndex, results } = searchState
      nextIndex = backward
        ? (Math.max(currentResultIndex, 0) + results.length - 1) % results.length
        : (currentResultIndex + 1) % results.length
    }
    searchState.currentResultIndex = nextIndex
    return searchState.results[nextIndex]
  }

  async function navigateToSearchResult(result: SearchResult) {
    const itemState = summaryItemStateMap.get(hypaV3Data.summaries[result.summaryIndex])
    if (result.type === 'summary') {
      searchState.isNavigating = true
      const textarea = itemState.originalRef
      textarea.scrollIntoView({ behavior: 'instant', block: 'center' })
      textarea.setSelectionRange(result.start, result.end)
      scrollToSelection(textarea)
      searchState.isNavigating = false
    } else {
      // Linked message buttons render only while the summary is expanded.
      collapsedSummaries.delete(result.summaryIndex)
      await tick()
      const button = itemState.chatMemoRefs[result.memoIndex]
      button.scrollIntoView({ behavior: 'instant', block: 'center' })
      button.classList.add('ring-2', 'ring-lightborderc')
      window.setTimeout(() => button.classList.remove('ring-2', 'ring-lightborderc'), 1000)
    }
  }

  function scrollToSelection(textarea: HTMLTextAreaElement) {
    // Match textarea wrapping and font to measure the text before the selection.
    const textBeforeSelection = textarea.value.substring(0, textarea.selectionStart)
    const tempDiv = document.createElement('div')
    tempDiv.style.position = 'absolute'
    tempDiv.style.whiteSpace = 'pre-wrap'
    tempDiv.style.overflowWrap = 'break-word'
    tempDiv.style.font = window.getComputedStyle(textarea).font
    tempDiv.style.width = `${textarea.offsetWidth}px`
    tempDiv.style.visibility = 'hidden'
    tempDiv.textContent = textBeforeSelection
    document.body.appendChild(tempDiv)
    const selectionTop = tempDiv.offsetHeight
    document.body.removeChild(tempDiv)
    textarea.scrollTop = selectionTop - textarea.clientHeight / 2
  }

  function isSummaryVisible(index: number): boolean {
    const summary = hypaV3Data.summaries[index]
    return (
      shouldShowSummary(summary, filterState.showImportantOnly, filterState.selectedCategoryFilter) &&
      (!filterSelected ||
        !hypaV3Data.metrics ||
        Object.values(hypaV3Data.metrics).some(indexes => indexes.includes(index)))
    )
  }

  function isResummarySearchMatch(summary: SerializableSummary, index: number): boolean {
    const query = resummarySearch.trim().toLowerCase()
    if (!query) return true
    return (
      (index + 1).toString().includes(query) ||
      summary.text.toLowerCase().includes(query) ||
      summary.chatMemos.some(memo => memo?.toLowerCase().includes(query))
    )
  }

  function getResummarySelectedLabel(): string {
    const indexText = resummaryState.selectedIndices.map(index => `#${index + 1}`).join(', ')
    return language.hypaV3Modal.reSummarizeSelectedSummaries.replace('{0}', indexText)
  }
  let modalWindow = $state<HTMLElement>()

  // Focusing the first field would open the mobile keyboard; focus the scrollable window instead.
  function focusModalWindow(event: Event) {
    event.preventDefault()
    modalWindow?.focus({ preventScroll: true })
  }

  function reopenModalFromRequestStatus() {
    if (!summaryAbortController.signal.aborted) overlayState.hypaV3ModalOpen = true
  }
</script>

{#snippet summaryCard(summaryIndex: number)}
  <ModalSummaryItem
    {summaryIndex}
    {hypaV3Data}
    {summaryItemStateMap}
    bind:expandedMessageState
    bind:searchState
    {filterSelected}
    {categories}
    selectable={resummaryMode}
    selected={selectedSummaries.has(summaryIndex)}
    collapsed={collapsedSummaries.has(summaryIndex)}
    summarySignal={summaryAbortController.signal}
    onRequestStatusActivate={reopenModalFromRequestStatus}
    onToggleSummarySelection={handleToggleSummarySelection}
    onToggleCollapse={handleToggleCollapse}
  />
{/snippet}

<Dialog
  bind:open={overlayState.hypaV3ModalOpen}
  keepMounted
  closable={false}
  ariaLabel={language.hypaV3Modal.titleLabel}
  onOpenAutoFocus={focusModalWindow}
  contentClass="max-w-3xl gap-0 p-3 sm:p-6 {hypaV3Data?.summaries.length === 0 && !manualSummaryMode && !resummaryMode
    ? 'h-fit'
    : 'h-full'}"
  bodyClass="flex min-h-0 flex-1 flex-col"
>
  <div bind:this={modalWindow} tabindex="-1" class="flex min-h-0 flex-1 flex-col outline-none">
    <ModalHeader
      bind:searchState
      showImportantOnly={filterState.showImportantOnly}
      {manualSummaryMode}
      {resummaryMode}
      {filterSelected}
      onToggleImportant={() => {
        filterState.showImportantOnly = !filterState.showImportantOnly
      }}
      onToggleFilterSelected={() => {
        filterSelected = !filterSelected
      }}
      onResetData={handleResetData}
      onToggleManualSummaryMode={handleToggleManualSummaryMode}
      onToggleResummaryMode={handleToggleResummaryMode}
      onOpenCategoryManager={() => (categoryManagerOpen = true)}
    />

    <ManualSummaryPanel
      bind:this={manualPanel}
      bind:enabled={manualSummaryMode}
      {hypaV3Data}
      summarySignal={summaryAbortController.signal}
      onRequestStatusActivate={reopenModalFromRequestStatus}
      onApplied={collapseAllSummaries}
    />

    {#if resummaryMode}
      {#if resummaryState}
        <div class="pb-2 text-xs text-subtext">
          {getResummarySelectedLabel()}
        </div>
        <SummaryResult
          summaryResultState={resummaryState}
          onReroll={() => runResummary(resummaryState.selectedIndices, 'Re-summarize Retry Failed')}
          onApply={applyResummary}
          onCancel={() => (resummaryState = null)}
        />
      {:else}
        <div class="flex min-h-0 flex-1 flex-col gap-3">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input placeholder={language.hypaV3Modal.reSummarizeSearchPlaceholder} bind:value={resummarySearch} />
            <Button
              variant="primary"
              className="w-full sm:w-24"
              disabled={selectedSummaries.size < 2}
              onclick={() =>
                runResummary(
                  [...selectedSummaries].sort((a, b) => a - b),
                  'Re-summarize Failed',
                )}
            >
              {language.hypaV3Modal.reSummarize}
            </Button>
          </div>

          <div class="text-xs text-subtext">
            {language.hypaV3Modal.reSummarizeSelectedCount.replace('{0}', selectedSummaries.size.toString())}
          </div>

          <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto sm:gap-4" tabindex="-1">
            {#each hypaV3Data.summaries as summary, i (JSON.stringify([i, summary.chatMemos]))}
              {#if isSummaryVisible(i) && isResummarySearchMatch(summary, i)}
                {@render summaryCard(i)}
              {/if}
            {/each}
          </div>
        </div>
      {/if}
    {:else if !manualSummaryMode}
      {#if searchState && hypaV3Data.summaries.length > 0}
        <ModalSearch {searchState} onSearch={performSearch} />
      {/if}

      <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto sm:gap-4" tabindex="-1">
        {#if hypaV3Data.summaries.length === 0}
          <EmptyState title={language.hypaV3Modal.noSummariesLabel} description="" layout="section" density="compact" />
        {/if}

        {#each hypaV3Data.summaries as summary, i (JSON.stringify([i, summary.chatMemos]))}
          {#if isSummaryVisible(i)}
            {@render summaryCard(i)}
          {/if}
        {/each}

        <NextSummarizationTarget />
      </div>
    {/if}
  </div>
</Dialog>

<CategoryManagerModal
  bind:open={categoryManagerOpen}
  bind:searchState
  {filterState}
  onCategoryFilter={categoryId => (filterState.selectedCategoryFilter = categoryId)}
/>
