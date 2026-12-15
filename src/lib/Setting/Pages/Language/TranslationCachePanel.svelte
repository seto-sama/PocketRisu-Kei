<script lang="ts">
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { Collapsible } from 'bits-ui'
    import {
        ArrowDownUpIcon,
        ChevronDownIcon,
        CopyIcon,
        DownloadIcon,
        UploadIcon,
        LanguagesIcon,
        SquarePenIcon,
        ScrollTextIcon,
        SearchIcon,
        Trash2Icon,
    } from '@lucide/svelte'
    import Button from '../../../UI/components/Button.svelte'
    import Input from '../../../UI/components/Input.svelte'
    import Textarea from '../../../UI/components/Textarea.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import Help from 'src/lib/Others/Help.svelte'
    import { language } from 'src/lang'
    import {
        alertClear,
        alertConfirm,
        alertError,
        alertNormal,
        alertProgress,
        alertWait,
        notifyError,
        notifySuccess,
    } from 'src/ts/alert.svelte'
    import { copyText } from 'src/ts/clipboard/keiClipboard.svelte'
    import {
        clearLLMCache,
        deleteLLMCache,
        exportLLMCacheAsJSON,
        importLLMCacheFromJSON,
        listLLMCacheEntries,
        prepareUnusedLLMCacheCleanup,
        setLLMCache,
        subscribeLLMTranslationCache,
        type LLMCacheEntry,
    } from 'src/ts/translator/translationCache'
    import { downloadFile } from 'src/ts/globalApi.svelte'
    import { selectFileByDom } from 'src/ts/util'
    import { DBState } from 'src/ts/stores.svelte'
    import { untrack } from 'svelte'

    const CACHE_PAGE_SIZE = 100
    const cacheEditorHeight = $derived(`${(10 + DBState.db.textAreaSize) * 2}rem`)

    let cacheAllEntries = $state<LLMCacheEntry[]>([])
    let cacheSearch = $state('')
    let cacheLoading = $state<'first' | 'more' | null>('first')
    let cacheHasMore = $state(false)
    let cacheNextOffset = $state(0)
    let cacheTotal = $state(0)
    let cacheMatchTotal = $state(0)
    // Paging must keep the query its first page was fetched with.
    let cacheLoadedQuery = $state('')
    let cacheBytes = $state<number | null>(null)
    let cacheLoadError = $state<string | null>(null)
    let expandedCacheEntries = $state<Record<string, boolean>>({})
    let originalVisibleCacheEntries = $state<Record<string, boolean>>({})
    let editingCacheKey = $state<string | null>(null)
    let editingCacheValue = $state('')
    let cacheLoadRequestId = 0

    function resetTranslationCacheEditState() {
        editingCacheKey = null
        editingCacheValue = ''
    }

    let cacheQuery = $derived(cacheSearch.trim())
    async function loadTranslationCacheEntries(append = false) {
        if (append && (cacheLoading || !cacheHasMore)) return
        const requestId = ++cacheLoadRequestId
        const query = append ? cacheLoadedQuery : cacheQuery
        cacheLoading = append ? 'more' : 'first'
        cacheLoadError = null
        try {
            const result = await listLLMCacheEntries({
                limit: CACHE_PAGE_SIZE,
                offset: append ? cacheNextOffset : 0,
                search: query,
            })
            if (requestId !== cacheLoadRequestId) return
            cacheLoadedQuery = query
            if (append) {
                const existing = new Set(cacheAllEntries.map(entry => entry.key))
                cacheAllEntries.push(...result.entries.filter(entry => !existing.has(entry.key)))
            } else {
                cacheAllEntries = result.entries
            }
            cacheHasMore = result.hasMore
            cacheNextOffset = result.nextOffset
            cacheTotal = result.total
            cacheMatchTotal = result.matched
            cacheBytes = result.bytes
        } catch (error) {
            if (requestId === cacheLoadRequestId)
                cacheLoadError = error instanceof Error ? error.message : String(error)
        } finally {
            if (requestId === cacheLoadRequestId) cacheLoading = null
        }
    }

    async function copyTranslationCacheEntry(entry: LLMCacheEntry) {
        try {
            await copyText(`${entry.key}\n\n---\n\n${entry.value}`)
            notifySuccess(language.copied)
        } catch (error) {
            notifyError(error)
        }
    }

    async function deleteTranslationCacheEntry(entry: LLMCacheEntry) {
        if (!(await alertConfirm(language.deleteTranslationCacheEntryConfirm))) {
            return
        }

        try {
            await deleteLLMCache(entry.key)
            const nextExpanded = { ...expandedCacheEntries }
            delete nextExpanded[entry.key]
            expandedCacheEntries = nextExpanded
            const nextOriginalVisible = { ...originalVisibleCacheEntries }
            delete nextOriginalVisible[entry.key]
            originalVisibleCacheEntries = nextOriginalVisible
            notifySuccess(language.deleteTranslationCacheEntrySuccess)
            if (editingCacheKey === entry.key) {
                resetTranslationCacheEditState()
            }
        } catch (error) {
            notifyError(error)
        }
    }

    function openEditTranslationCacheEntry(entry: LLMCacheEntry) {
        editingCacheKey = entry.key
        editingCacheValue = entry.value
    }

    function cancelEditTranslationCacheEntry() {
        resetTranslationCacheEditState()
    }

    async function saveEditingTranslationCacheEntry() {
        if (!editingCacheKey) {
            return
        }

        try {
            const key = editingCacheKey
            await setLLMCache(key, editingCacheValue, { undo: true })
            resetTranslationCacheEditState()
        } catch (error) {
            notifyError(error)
        }
    }

    function cacheProgress(title: string) {
        alertProgress(title, 0)
        return (done: number, total: number) =>
            alertProgress(title, total ? (done / total) * 100 : 100, {
                detail: `${done} / ${total}`,
            })
    }

    async function exportCache() {
        try {
            const cache = await exportLLMCacheAsJSON(cacheProgress(language.exportTranslationCache))
            if (!cache) {
                alertNormal(language.exportTranslationCacheEmpty)
                return
            }
            await downloadFile('translation_cache.json', cache)
            notifySuccess(language.browserDownloadStarted)
        } catch (error: any) {
            alertError(error?.message ?? String(error))
        }
    }

    async function importCache() {
        try {
            const files = await selectFileByDom(['*'])
            if (!files?.length) return
            if (!(await alertConfirm(language.importTranslationCacheConfirm))) return
            const { count, failed } = await importLLMCacheFromJSON(
                files[0],
                cacheProgress(language.importTranslationCache),
            )
            if (failed) {
                alertError(
                    language.importTranslationCacheFailed.replace('{0}', String(count)).replace('{1}', String(failed)),
                )
            } else {
                notifySuccess(language.importTranslationCacheSuccess.replace('{0}', String(count)))
            }
        } catch (error: any) {
            alertError(error?.message ?? String(error))
        }
    }

    async function clearCache() {
        if (!(await alertConfirm(language.clearTranslationCacheConfirm))) return
        try {
            alertWait(language.deleteAll)
            await clearLLMCache()
            expandedCacheEntries = {}
            originalVisibleCacheEntries = {}
            resetTranslationCacheEditState()
            alertNormal(language.clearTranslationCacheSuccess)
        } catch (error: any) {
            alertError(error?.message ?? String(error))
        }
    }

    async function cleanupUnusedCache() {
        try {
            alertProgress(language.cleanupUnusedTranslationCacheProgressLoadingCache, 0)
            const plan = await prepareUnusedLLMCacheCleanup(() =>
                alertProgress(language.cleanupUnusedTranslationCacheProgressScanningChats, 35),
            )
            alertClear()
            if (!plan) return notifySuccess(language.cleanupUnusedTranslationCacheNoop)
            if (!(await alertConfirm(language.cleanupUnusedTranslationCacheConfirm(plan.count, plan.bytes)))) return
            const progress = (done: number) =>
                alertProgress(
                    language.cleanupUnusedTranslationCacheProgressDeleting(done, plan.count),
                    (done / plan.count) * 100,
                )
            progress(0)
            await plan.remove(progress)
            notifySuccess(language.cleanupUnusedTranslationCacheSuccess(plan.count, plan.bytes))
        } catch (error) {
            notifyError(error)
        }
    }

    $effect(() => {
        cacheQuery
        untrack(() => loadTranslationCacheEntries())
    })

    $effect(() =>
        subscribeLLMTranslationCache((key, value) => {
            if (key === null) {
                void loadTranslationCacheEntries()
                return
            }
            const index = cacheAllEntries.findIndex(entry => entry.key === key)
            if (index < 0) return
            if (value === null) {
                cacheAllEntries.splice(index, 1)
                cacheNextOffset = Math.max(0, cacheNextOffset - 1)
                cacheTotal = Math.max(0, cacheTotal - 1)
                cacheMatchTotal = Math.max(0, cacheMatchTotal - 1)
            } else if (cacheAllEntries[index].value !== value) {
                cacheAllEntries[index].value = value
                // An edit can drop a row from the matched set, shifting the next page's offset.
                if (cacheLoadedQuery) void loadTranslationCacheEntries()
            }
        }),
    )
</script>

<div class="flex flex-col w-full">
    <SettingLayout variant="panel" className="mt-2">
        <div class="flex items-baseline justify-between gap-2 mb-3 flex-wrap">
            <div class="flex items-center gap-2 text-maintext">
                <ArrowDownUpIcon size={16} />
                <span class="font-medium">{language.translationCacheManagement}</span>
            </div>
            <span class="text-subtext text-sm tabular-nums">
                {cacheBytes === null ? language.loading : language.translationCacheUsage(cacheBytes, cacheTotal)}
            </span>
        </div>
        <div class="flex flex-col gap-3">
            {#each [{ title: language.exportTranslationCache, desc: language.help.exportTranslationCacheDesc, icon: DownloadIcon, action: exportCache, variant: 'outline' as const }, { title: language.importTranslationCache, desc: language.help.importTranslationCacheDesc, icon: UploadIcon, action: importCache, variant: 'outline' as const, filePicker: true }, { title: language.cleanupUnusedTranslationCache, desc: language.help.cleanupUnusedTranslationCacheDesc, icon: Trash2Icon, action: cleanupUnusedCache, variant: 'outline' as const }] as operation}
                <SettingLayout
                    variant="action"
                    title={operation.title}
                    description={operation.desc}
                    actionLabel={operation.title}
                    onAction={operation.action}
                    actionFilePicker={operation.filePicker}
                    actionVariant={operation.variant}
                    actionIcon={operation.icon}
                />
            {/each}
        </div>
    </SettingLayout>
    <SettingLayout variant="panel" className="!mb-0">
        <div class="flex items-center gap-2 text-maintext font-medium mb-3">
            <SearchIcon size={16} />
            <span>{language.translationCacheEntries}</span>
            <Help key="translationCacheSearchLimit" />
        </div>

        <SettingLayout variant="search">
            <Input
                bind:value={cacheSearch}
                commitMode="debounce"
                placeholder={language.translationCacheSearchPlaceholder}
            />
            {#snippet control()}
                <Button
                    variant="destructive"
                    size="default"
                    onclick={clearCache}
                    disabled={cacheLoading !== null || cacheTotal === 0}
                >
                    <Trash2Icon />
                    {language.deleteAll}
                </Button>
            {/snippet}
        </SettingLayout>

        <SettingLayout
            variant="status"
            shownCount={cacheAllEntries.length}
            totalCount={cacheLoadedQuery ? cacheMatchTotal : cacheTotal}
            className="mt-3"
            loading={cacheLoading === 'first'}
            loadingLabel={language.loading}
            error={cacheLoadError}
        />

        {#if cacheAllEntries.length > 0}
            <SettingLayout variant="list">
                {#each cacheAllEntries as entry (entry.key)}
                    <Collapsible.Root
                        open={expandedCacheEntries[entry.key] === true}
                        onOpenChange={value => {
                            expandedCacheEntries = { ...expandedCacheEntries, [entry.key]: value }
                        }}
                    >
                        <Collapsible.Trigger class="w-full text-left group">
                            <SettingLayout
                                variant="item"
                                className="gap-2 risu-interactive-surface group-focus-visible:bg-selected/30"
                            >
                                <span class="flex-1 min-w-0 truncate text-sm text-maintext">{entry.key}</span>
                                <ChevronDownIcon
                                    size={16}
                                    class="shrink-0 text-subtext transition-transform group-data-[state=open]:rotate-180"
                                />
                            </SettingLayout>
                        </Collapsible.Trigger>

                        <Collapsible.Content class="bg-darkbg/60">
                            <div class="p-3 text-xs text-subtext space-y-3">
                                {#if originalVisibleCacheEntries[entry.key]}
                                    <pre
                                        class="overflow-auto whitespace-pre-wrap break-all bg-lightbg/50 border border-darkborderc/50 rounded px-4 py-2 text-maintext font-mono"
                                        style:height={cacheEditorHeight}>{entry.key}</pre>
                                {/if}
                                {#if editingCacheKey === entry.key}
                                    <Textarea
                                        bind:value={editingCacheValue}
                                        commitMode="input"
                                        fullwidth
                                        actionBar={true}
                                        className="bg-lightbg/50"
                                        contentClassName="font-mono whitespace-pre-wrap break-all"
                                        style={`height:${cacheEditorHeight};min-height:${cacheEditorHeight}`}
                                    />
                                {:else}
                                    <pre
                                        class="overflow-auto whitespace-pre-wrap break-all bg-lightbg/50 border border-darkborderc/50 rounded px-4 py-2 text-maintext font-mono"
                                        style:height={cacheEditorHeight}>{entry.value}</pre>
                                {/if}
                                <div class="flex items-center justify-between gap-2">
                                    <div class="flex flex-wrap gap-2">
                                        {#if editingCacheKey === entry.key}
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onclick={cancelEditTranslationCacheEntry}
                                            >
                                                <span>{language.cancel}</span>
                                            </Button>
                                            <Button
                                                variant="primary"
                                                size="sm"
                                                onclick={saveEditingTranslationCacheEntry}
                                            >
                                                <span>{language.editTranslationSave}</span>
                                            </Button>
                                        {:else}
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onclick={() => copyTranslationCacheEntry(entry)}
                                            >
                                                <CopyIcon />
                                                <span>{language.copy}</span>
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onclick={() => openEditTranslationCacheEntry(entry)}
                                            >
                                                <SquarePenIcon />
                                                <span>{language.edit}</span>
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onclick={() => {
                                                    originalVisibleCacheEntries = {
                                                        ...originalVisibleCacheEntries,
                                                        [entry.key]: !originalVisibleCacheEntries[entry.key],
                                                    }
                                                }}
                                            >
                                                <LanguagesIcon />
                                                <span>
                                                    {originalVisibleCacheEntries[entry.key]
                                                        ? language.translationCacheHideOriginal
                                                        : language.translationCacheShowOriginal}
                                                </span>
                                            </Button>
                                        {/if}
                                    </div>
                                    <div class="flex justify-end">
                                        <Button
                                            variant="destructive"
                                            size="sm"
                                            onclick={() => deleteTranslationCacheEntry(entry)}
                                        >
                                            <Trash2Icon />
                                            <span>{language.delete}</span>
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        </Collapsible.Content>
                    </Collapsible.Root>
                {/each}
            </SettingLayout>
        {:else if !cacheLoadError}
            <div class="flex flex-col items-center justify-center text-center py-16 bg-darkbg/30">
                <ScrollTextIcon size={48} class="text-subtext mb-3 opacity-50" />
                {#if cacheLoading === 'first'}
                    <div class="text-maintext font-medium">{language.loading}</div>
                {:else if cacheQuery}
                    <EmptyState />
                {:else}
                    <EmptyState
                        title={language.exportTranslationCacheEmpty}
                        description={language.translationCacheEmptyDesc}
                    />
                {/if}
            </div>
        {/if}

        {#if cacheHasMore}
            <div class="flex justify-center mt-3">
                <Button
                    variant="outline"
                    size="sm"
                    disabled={cacheLoading !== null}
                    onclick={() => loadTranslationCacheEntries(true)}
                >
                    {cacheLoading === 'more' ? language.systemLogsLoading : language.systemLogsLoadMore}
                </Button>
            </div>
        {/if}
    </SettingLayout>
</div>
