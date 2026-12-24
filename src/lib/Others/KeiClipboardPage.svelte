<script lang="ts">
  import { onMount } from 'svelte'
  import PaletteSearch from './PaletteSearch.svelte'
  import { formatRelative } from 'src/ts/util/dateTime'
  import { ClipboardCopyIcon, PinIcon, PinOffIcon, Trash2Icon, XIcon } from '@lucide/svelte'
  import { Command } from 'bits-ui'
  import { language } from 'src/lang'
  import {
    clearKeiClipboard,
    pinKeiClipboardEntry,
    removeKeiClipboardEntry,
    keiClipboard,
    refreshKeiClipboard,
    reportKeiClipboardFailure,
    writeSystemClipboard,
  } from 'src/ts/clipboard/keiClipboard.svelte'
  import type { KeiClipboardEntry } from 'src/ts/clipboard/keiClipboardTypes'
  import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
  import Button from '../UI/components/Button.svelte'
  import IconButton from '../UI/components/IconButton.svelte'
  import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
  import { focusAdjacentRow } from 'src/lib/utils'

  interface Props {
    canPaste: boolean
    onBack?: () => void
    onChoose: (entry: KeiClipboardEntry | null) => void
  }
  let { canPaste, onBack, onChoose }: Props = $props()
  let query = $state('')
  let highlightedId = $state('')
  // Hover alone must not change which entry Enter chooses.
  let keyboardNavigating = $state(false)
  const filtered = $derived.by(() => {
    const needle = query.trim().toLocaleLowerCase()
    return needle
      ? keiClipboard.entries.filter(entry => entry.text.toLocaleLowerCase().includes(needle))
      : keiClipboard.entries
  })
  const hasUnpinned = $derived(keiClipboard.entries.some(entry => !entry.pinned))

  onMount(() => {
    void refreshKeiClipboard().catch(reportKeiClipboardFailure)
  })
  async function copyToSystem(entry: KeiClipboardEntry) {
    try {
      await writeSystemClipboard(entry.text)
      notifySuccess(language.copiedToSystemClipboard)
    } catch (error) {
      notifyError(error)
    }
  }

  function handleRowActionKeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    // Command would move its own highlight while focus stayed on this row's button.
    event.stopPropagation()
    const next = focusAdjacentRow(event, '[data-kei-clipboard-row]', { sameControl: true })
    if (!next?.dataset.entryId) return
    highlightedId = next.dataset.entryId
    keyboardNavigating = true
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !keyboardNavigating) {
      event.preventDefault()
      event.stopPropagation()
      keyboardNavigating = true
    } else if (event.key === 'Enter' && !keyboardNavigating) {
      event.preventDefault()
      event.stopPropagation()
      if (filtered[0]) onChoose(filtered[0])
    } else if (event.key === 'Delete' && event.shiftKey && keyboardNavigating) {
      const index = filtered.findIndex(item => item.id === highlightedId)
      if (index < 0) return
      event.preventDefault()
      const entry = filtered[index]
      highlightedId = (filtered[index + 1] ?? filtered[index - 1])?.id ?? ''
      removeKeiClipboardEntry(entry)
    }
  }
</script>

<PaletteSearch
  data-kei-clipboard-picker
  bind:highlightedId
  bind:query
  label={language.keiClipboardHistory}
  placeholder={language.keiClipboardSearch}
  {onBack}
  onClose={() => onChoose(null)}
  onkeydown={handleSearchKeydown}
>
  {#snippet actions()}
    {#if !onBack}
      <IconButton icon={XIcon} aria-label={language.close} data-risu-dialog-close onclick={() => onChoose(null)} />
    {/if}
  {/snippet}
  <Command.List
    class="min-h-0 flex-1 overflow-y-auto p-2"
    onpointermove={() => {
      keyboardNavigating = false
    }}
    onkeydown={handleRowActionKeydown}
  >
    <Command.Viewport class="flex flex-col gap-1">
      {#each filtered as entry (entry.id)}
        <div
          data-kei-clipboard-row
          data-entry-id={entry.id}
          class="group relative flex items-start gap-2 rounded-md px-3 py-2 hover:bg-selected/30 data-[selected=true]:bg-selected/50"
          data-selected={keyboardNavigating && highlightedId === entry.id}
        >
          <Command.Item value={entry.id} onSelect={() => onChoose(entry)} class="min-w-0 flex-1 cursor-pointer">
            <p class="line-clamp-3 whitespace-pre-wrap break-words text-sm text-maintext">
              {entry.text}
            </p>
            <p class="mt-1 flex items-center gap-1 text-xs text-subtext">
              {#if entry.pinned}<PinIcon size={12} />{/if}
              <span>{formatRelative(entry.createdAt)}</span>
              <span aria-hidden="true">·</span>
              <span>{entry.text.length.toLocaleString()}</span>
            </p>
          </Command.Item>
          <IconButtonGroup
            size="sm"
            className="-mr-1 shrink-0 opacity-70 group-hover:opacity-100"
            onkeydown={(event: KeyboardEvent) => {
              if (event.key === 'Enter') event.stopPropagation()
            }}
          >
            <IconButton
              title={language.keiClipboardCopyToSystem}
              onclick={() => copyToSystem(entry)}
              icon={ClipboardCopyIcon}
            />
            <IconButton
              title={entry.pinned ? language.keiClipboardUnpin : language.keiClipboardPin}
              active={entry.pinned}
              onclick={() => pinKeiClipboardEntry(entry, !entry.pinned)}
            >
              {#if entry.pinned}<PinOffIcon />{:else}<PinIcon />{/if}
            </IconButton>
            <IconButton
              tone="destructive"
              title={language.delete}
              onclick={() => removeKeiClipboardEntry(entry)}
              icon={Trash2Icon}
            />
          </IconButtonGroup>
        </div>
      {:else}
        <p class="px-1 py-6 text-center text-sm text-subtext">{language.keiClipboardEmpty}</p>
      {/each}
    </Command.Viewport>
  </Command.List>
</PaletteSearch>

<div class="relative flex h-11 shrink-0 items-center justify-between gap-2 border-t border-darkborderc/50 px-3">
  <span class="hidden text-xs text-subtext sm:inline">
    <kbd>Enter</kbd>
    {canPaste ? language.paste : language.copy} · <kbd>Shift+Delete</kbd>
    {language.delete}
  </span>
  <Button
    variant="ghost"
    size="sm"
    disabled={!hasUnpinned}
    onclick={async () => {
      if (await alertConfirm(language.keiClipboardClearConfirm)) clearKeiClipboard()
    }}
  >
    {language.keiClipboardClear}
  </Button>
</div>
