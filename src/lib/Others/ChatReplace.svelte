<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import type { Attachment } from 'svelte/attachments'
  import { SvelteSet } from 'svelte/reactivity'
  import { ArrowLeftIcon, ReplaceIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { notifyError } from 'src/ts/alert.svelte'
  import { isBusy } from 'src/ts/assistant/room'
  import { applyReplacement, messageSources, translationSources, type ReplaceSource } from 'src/ts/chatReplace'
  import { messageSender } from 'src/ts/assistant/messageTranslations'
  import { registerTextEntryEscapeHandler } from 'src/ts/gui/escapeKey'
  import { getCurrentCharacter, getCurrentChat } from 'src/ts/storage/database.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  import { createRangeFinder, excerptRanges, replaceRanges } from 'src/ts/textReplace'
  import { hasCachedTranslations } from 'src/ts/translator/cachedTranslations'
  import Button from '../UI/components/Button.svelte'
  import Checkbox from '../UI/components/Checkbox.svelte'
  import ChoiceGroup from '../UI/components/ChoiceGroup.svelte'
  import EmptyState from '../UI/components/EmptyState.svelte'
  import IconButton from '../UI/components/IconButton.svelte'

  interface Props {
    onBack: () => void
    onClose: () => void
  }
  let { onBack, onClose }: Props = $props()

  const pageSize = 50
  const excerptLimit = 3

  const card = $derived(getCurrentCharacter())
  const chat = $derived(getCurrentChat())
  const room = $derived({ db: DBState.db, card, chat })
  const translatable = $derived(hasCachedTranslations(DBState.db))
  let findInput: HTMLInputElement
  let find = $state('')
  let replacement = $state('')
  let caseSensitive = $state(true)
  let protectMarkup = $state(true)
  let target = $state(untrack(() => (translatable ? 'translation' : 'original')))
  let translations = $state.raw<ReplaceSource[]>([])
  let loading = $state.raw<{ done: number; total: number } | null>(null)
  let applying = $state(false)
  let shown = $state(pageSize)
  const excluded = new SvelteSet<number>()
  const expanded = new SvelteSet<number>()

  const busy = $derived(isBusy(chat))
  const sources = $derived(target === 'original' ? messageSources(chat) : translations)
  const findRanges = $derived(createRangeFinder({ find, caseSensitive, protectMarkup }))
  const matches = $derived(
    find
      ? sources
          .flatMap(source => {
            const ranges = findRanges(source.text)
            return ranges.length ? [{ ...source, ranges }] : []
          })
          .reverse()
      : [],
  )
  const selected = $derived(matches.filter(({ index }) => !excluded.has(index)))
  const selectedPlaces = $derived(selected.reduce((sum, { ranges }) => sum + ranges.length, 0))

  $effect(() => {
    if (target !== 'translation' || busy) {
      loading = null
      return
    }
    const current = room
    const request = new AbortController()
    translations = []
    loading = { done: 0, total: 0 }
    // Database reads while rendering must not restart the scan.
    untrack(() => translationSources(current, request.signal, (done, total) => (loading = { done, total })))
      .then(sources => (translations = sources))
      .catch(error => {
        if (!request.signal.aborted) notifyError(error)
      })
      .finally(() => {
        if (!request.signal.aborted) loading = null
      })
    return () => request.abort()
  })
  $effect.pre(() => {
    void [findRanges, target]
    untrack(() => {
      excluded.clear()
      expanded.clear()
      shown = pageSize
    })
  })
  onMount(() => findInput.focus())

  const closeOnEscape: Attachment<HTMLInputElement> = input =>
    registerTextEntryEscapeHandler(input, () => {
      onClose()
      return true
    })

  function toggleAll(checked: boolean) {
    excluded.clear()
    if (!checked) for (const { index } of matches) excluded.add(index)
  }

  async function apply() {
    applying = true
    try {
      await applyReplacement(
        room,
        selected.map(({ ranges, ...source }) => ({
          ...source,
          after: replaceRanges(source.text, ranges, replacement),
        })),
      )
      onClose()
    } catch (error) {
      notifyError(error)
    } finally {
      applying = false
    }
  }
</script>

<div class="relative flex min-h-0 flex-1 flex-col">
  <div class="flex h-14 shrink-0 items-center gap-3 px-4">
    <IconButton icon={ArrowLeftIcon} aria-label={language.serverDrive.back} onclick={onBack} />
    <input
      bind:this={findInput}
      bind:value={find}
      disabled={applying}
      class="min-w-0 flex-1 bg-transparent text-base text-maintext outline-none placeholder:text-subtext"
      aria-label={language.find}
      placeholder={language.find}
      onkeydown={event => {
        if (event.key === 'Backspace' && !find) onBack()
      }}
      {@attach closeOnEscape}
    />
  </div>
  <div class="flex h-12 shrink-0 items-center gap-3 border-t border-darkborderc/50 px-4">
    <ReplaceIcon size={18} class="mx-[3px] shrink-0 text-subtext" />
    <input
      bind:value={replacement}
      disabled={applying}
      class="min-w-0 flex-1 bg-transparent text-base text-maintext outline-none placeholder:text-subtext"
      aria-label={language.commandPalette.replaceWith}
      placeholder={language.commandPalette.replaceWith}
      {@attach closeOnEscape}
    />
  </div>
  <div
    class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-y border-darkborderc/50 px-4 py-2 text-sm text-subtext"
  >
    {#if translatable}
      <ChoiceGroup
        variant="segment"
        bind:value={target}
        disabled={applying}
        options={[
          { value: 'translation', label: language.partialEdit.translationLabel },
          { value: 'original', label: language.partialEdit.originalLabel },
        ]}
      />
    {/if}
    <Checkbox
      size="sm"
      margin={false}
      disabled={applying}
      bind:check={caseSensitive}
      name={language.commandPalette.replaceCase}
    />
    <Checkbox
      size="sm"
      margin={false}
      disabled={applying}
      bind:check={protectMarkup}
      name={language.commandPalette.replaceProtect}
    />
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto p-2">
    {#if busy}
      <p class="px-3 py-2 text-sm text-subtext">{language.commandPalette.replaceBusy}</p>
    {:else if loading}
      <p class="px-3 py-2 text-sm text-subtext" role="status">
        {language.commandPalette.replaceLoading(loading.done, loading.total)}
      </p>
    {:else if find}
      {#each matches.slice(0, shown) as match (match.index)}
        {const sender = $derived(messageSender(room, match.message))}
        <div class="rounded-md px-3 py-1.5 text-sm hover:bg-selected/50">
          <label class="flex cursor-pointer items-start gap-3">
            <Checkbox
              hiddenName
              size="sm"
              margin={false}
              disabled={applying}
              name={`${sender} #${match.index + 1}`}
              bind:check={
                () => !excluded.has(match.index),
                checked => {
                  if (checked) excluded.delete(match.index)
                  else excluded.add(match.index)
                }
              }
            />
            <span class="min-w-0 flex-1">
              <span class="break-words whitespace-normal text-maintext">
                {#each excerptRanges(match.text, match.ranges, expanded.has(match.index) ? Infinity : excerptLimit) as part, index (index)}
                  {#if !part.match}
                    {part.text}
                  {:else}
                    <del class="rounded-sm bg-danger/20 text-danger">{part.text}</del>{#if replacement}<ins
                        class="rounded-sm bg-success/20 text-success no-underline"
                      >
                        {replacement}
                      </ins>{/if}
                  {/if}
                {/each}
              </span>
              <span class="block truncate text-xs text-subtext">
                {sender} · #{match.index + 1} · {language.commandPalette.replacePlaces(match.ranges.length)}
              </span>
            </span>
          </label>
          {#if match.ranges.length > excerptLimit && !expanded.has(match.index)}
            <Button variant="link" size="xs" className="ml-6" onclick={() => expanded.add(match.index)}>
              {language.loadMore} ({match.ranges.length - excerptLimit})
            </Button>
          {/if}
        </div>
      {:else}
        <EmptyState layout="section" />
      {/each}
      {#if matches.length > shown}
        <Button variant="ghost" size="sm" className="w-full" onclick={() => (shown += pageSize)}>
          {language.loadMore} ({matches.length - shown})
        </Button>
      {/if}
    {/if}
  </div>

  <div class="flex h-12 shrink-0 items-center justify-between gap-3 border-t border-darkborderc/50 px-4 text-sm">
    {#if matches.length && !busy}
      <Checkbox
        size="sm"
        margin={false}
        disabled={applying}
        check={selected.length === matches.length}
        indeterminate={selected.length > 0 && selected.length < matches.length}
        onChange={toggleAll}
        name={language.commandPalette.replaceSummary(selected.length, selectedPlaces)}
      />
    {/if}
    <Button
      variant={replacement ? 'primary' : 'destructive'}
      size="sm"
      className="ml-auto"
      disabled={applying || busy || !selected.length || find === replacement}
      onclick={apply}
    >
      {replacement ? language.commandPalette.replaceApply : language.commandPalette.replaceRemove}
    </Button>
  </div>
</div>
