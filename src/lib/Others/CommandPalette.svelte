<script lang="ts">
  import { untrack } from 'svelte'
  import { Command } from 'bits-ui'
  import { ArrowLeftIcon, CornerDownLeftIcon, LoaderCircleIcon, PaletteIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import {
    messageGroups,
    paletteGroups,
    type PaletteEntry,
    type PaletteScope,
    type PaletteShell,
  } from 'src/ts/commandPalette'
  import { applyKeiClipboardChoice } from 'src/ts/clipboard/keiClipboard.svelte'
  import { hotkeyLabels } from 'src/ts/defaulthotkeys'
  import { getFileSrc } from 'src/ts/globalApi.svelte'
  import { captureClipboardTarget, focusedEditableField } from 'src/ts/gui/editableField'
  import { isMobile } from 'src/ts/platform'
  import { commandPaletteItems } from 'src/ts/setting/displaySettingsData.svelte'
  import { forageStorage } from 'src/ts/storage/client'
  import type { MessageSearchResult } from 'src/ts/storage/nodeStorage'
  import { DBState, overlayState } from 'src/ts/stores.svelte'
  import SettingRenderer from '../Setting/SettingRenderer.svelte'
  import AvatarFallback from '../UI/AvatarFallback.svelte'
  import Button from '../UI/components/Button.svelte'
  import EmptyState from '../UI/components/EmptyState.svelte'
  import IconButton from '../UI/components/IconButton.svelte'
  import ChatReplace from './ChatReplace.svelte'
  import KeiClipboardPage from './KeiClipboardPage.svelte'
  import PaletteDialog from './PaletteDialog.svelte'
  import PaletteSearch from './PaletteSearch.svelte'
  import PluginDefinedIcon from './PluginDefinedIcon.svelte'

  const minimumMessageQuery = 2
  const messageQueryDelay = 200
  const noMessages: MessageSearchResult = { hits: [], more: false }

  let shell: PaletteShell = $props()
  let query = $state('')
  let highlightedId = $state('')
  // Separate from overlayState so the contents survive the closing animation.
  let scope = $state<PaletteScope>('all')
  const messageQuery = $derived(scope !== 'settings' && query.trim().length >= minimumMessageQuery ? query.trim() : '')
  let messages = $state.raw<MessageSearchResult>(noMessages)
  let messageSearch = $state<'idle' | 'busy' | 'failed'>('idle')
  let customizing = $state(false)
  let field = $state.raw<HTMLElement | null>(null)
  let viewportRef = $state<HTMLElement | null>(null)
  let chosen: (() => unknown) | undefined
  let clipboardTarget = $state.raw<ReturnType<typeof captureClipboardTarget>>(null)
  const groups = $derived([
    ...paletteGroups(query, scope, DBState.db, shell, field),
    ...(messageQuery ? messageGroups(messages.hits, messageQuery, scope, DBState.db, shell) : []),
  ])
  const placeholder = $derived(
    scope === 'settings'
      ? language.searchSettingsPlaceholder
      : scope === 'messages'
        ? language.commandPalette.messagesPlaceholder
        : language.commandPalette.placeholder,
  )

  $effect.pre(() => {
    const opened = overlayState.commandPalette
    if (!opened) return
    untrack(() => {
      query = ''
      scope = opened
      customizing = false
      chosen = undefined
      field = focusedEditableField()
      clipboardTarget = captureClipboardTarget(field)
    })
  })
  $effect.pre(() => {
    void query
    if (!overlayState.commandPalette) return
    highlightedId = ''
    if (viewportRef) viewportRef.scrollTop = 0
  })
  // Late message matches must not move the highlight.
  $effect.pre(() => {
    if (!overlayState.commandPalette) return
    if (groups.some(group => group.entries.some(entry => entry.id === highlightedId))) return
    highlightedId = groups[0]?.entries[0]?.id ?? ''
  })
  $effect(() => {
    const text = messageQuery
    messages = noMessages
    messageSearch = text ? 'busy' : 'idle'
    if (!text) return
    const request = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const result = await forageStorage.searchMessages(text, request.signal)
        if (request.signal.aborted) return
        messages = result
        messageSearch = 'idle'
      } catch (error) {
        if (request.signal.aborted) return
        console.error('[commandPalette] Message search failed', error)
        messageSearch = 'failed'
      }
    }, messageQueryDelay)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  })

  function close() {
    overlayState.commandPalette = null
  }

  function back() {
    scope = 'all'
    query = ''
  }

  function choose(entry: PaletteEntry) {
    if (entry.page) {
      scope = entry.page.scope
      query = entry.page.query ?? ''
      return
    }
    chosen = entry.run
    close()
  }

  // Run after this dialog restores focus.
  function runChosen() {
    if (chosen) setTimeout(chosen)
    chosen = undefined
    clipboardTarget = null
  }
</script>

<PaletteDialog
  bind:open={
    () => overlayState.commandPalette !== null,
    open => {
      if (!open) close()
    }
  }
  ariaLabel={language.hotkeyDesc.quickMenu}
  onCloseAutoFocus={runChosen}
>
  {#if customizing}
    <div class="relative flex min-h-0 flex-1 flex-col">
      <div class="flex h-14 shrink-0 items-center gap-3 border-b border-darkborderc/50 px-4">
        <IconButton icon={ArrowLeftIcon} aria-label={language.serverDrive.back} onclick={() => (customizing = false)} />
        <span>{language.commandPalette.customize}</span>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-4">
        <SettingRenderer items={commandPaletteItems} compact />
      </div>
    </div>
  {:else if scope === 'clipboard'}
    <KeiClipboardPage
      canPaste={!!clipboardTarget}
      onBack={back}
      onChoose={entry => {
        const target = clipboardTarget
        chosen = () => applyKeiClipboardChoice(entry, target)
        close()
      }}
    />
  {:else if scope === 'replace'}
    <ChatReplace onBack={back} onClose={close} />
  {:else}
    <PaletteSearch
      bind:highlightedId
      bind:query
      label={language.hotkeyDesc.quickMenu}
      {placeholder}
      onBack={scope === 'all' ? undefined : back}
      onClose={close}
    >
      {#snippet actions()}
        {#if messageSearch === 'busy'}
          <LoaderCircleIcon size={18} class="shrink-0 animate-spin text-subtext" aria-label={language.loading} />
        {/if}
      {/snippet}

      <Command.List bind:ref={viewportRef} class="min-h-0 flex-1 overflow-y-auto p-2">
        <Command.Viewport>
          {#each groups as group (group.id)}
            <Command.Group value={group.id}>
              <Command.GroupHeading class="px-3 pt-2 pb-1 text-xs text-subtext">{group.title}</Command.GroupHeading>
              <Command.GroupItems>
                {#each group.entries as entry (entry.id)}
                  <Command.Item
                    value={entry.id}
                    data-file-picker={entry.filePicker}
                    onSelect={() => choose(entry)}
                    class={[
                      'relative flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 text-sm',
                      'before:absolute before:left-0 before:h-4 before:w-[3px] before:rounded-full before:bg-primary before:opacity-0',
                      'data-selected:bg-selected/50 data-selected:before:opacity-100',
                    ]}
                  >
                    <span class="flex size-5 shrink-0 items-center justify-center text-subtext">
                      {#if entry.icon}
                        <entry.icon size={18} />
                      {:else if entry.pluginIcon}
                        <PluginDefinedIcon ico={entry.pluginIcon} />
                      {:else if entry.portrait}
                        {#await getFileSrc(entry.portrait) then src}
                          <img {src} alt="" class="size-5 rounded-sm object-cover object-top" />
                        {/await}
                      {:else}
                        <AvatarFallback className="size-5 rounded-sm" iconSize={12} />
                      {/if}
                    </span>
                    {#if entry.excerpt}
                      <span class="min-w-0 flex-1">
                        <span class="line-clamp-2 break-words text-maintext">
                          {entry.excerpt.before}<mark class="rounded-sm bg-primary/40 text-inherit">
                            {entry.excerpt.match}
                          </mark>{entry.excerpt.after}
                        </span>
                        <span class="block truncate text-xs text-subtext">{entry.label} · {entry.detail}</span>
                      </span>
                    {:else}
                      <span class="flex min-w-0 flex-1 items-baseline gap-3">
                        <span class="truncate text-maintext">{entry.label}</span>
                        {#if entry.detail}
                          <span class="min-w-0 flex-1 truncate text-xs text-subtext">{entry.detail}</span>
                        {/if}
                      </span>
                    {/if}
                    {#if entry.hotkey && !isMobile}
                      <span class="flex shrink-0 gap-1">
                        {#each hotkeyLabels(entry.hotkey) as key (key)}
                          <kbd class="rounded border border-darkborderc/60 bg-darkbg/40 px-1.5 text-xs text-subtext">
                            {key}
                          </kbd>
                        {/each}
                      </span>
                    {/if}
                  </Command.Item>
                {/each}
              </Command.GroupItems>
            </Command.Group>
          {:else}
            {#if scope === 'settings' ? !query.trim() : scope === 'messages' && !messageQuery}
              <p class="px-3 py-2 text-sm text-subtext">
                {scope === 'settings' ? language.searchSettingsHint : language.commandPalette.messagesHint}
              </p>
            {:else if messageSearch === 'idle'}
              <EmptyState layout="section" />
            {/if}
          {/each}
          {#if messageSearch === 'failed'}
            <p class="px-3 py-2 text-sm text-danger">{language.commandPalette.messagesFailed}</p>
          {:else if scope === 'messages' && messages.more}
            <p class="px-3 py-2 text-sm text-subtext">{language.commandPalette.messagesTruncated}</p>
          {/if}
        </Command.Viewport>
      </Command.List>
    </PaletteSearch>

    <div class="relative flex h-11 shrink-0 items-center justify-between border-t border-darkborderc/50 px-2">
      <Button variant="ghost" size="sm" onclick={() => (customizing = true)}>
        <PaletteIcon />
        {language.commandPalette.customize}
      </Button>
      {#if !isMobile}
        <span class="flex items-center gap-2 px-2 text-xs text-subtext">
          {language.run}
          <kbd class="rounded border border-darkborderc/60 bg-darkbg/40 p-1"><CornerDownLeftIcon size={12} /></kbd>
        </span>
      {/if}
    </div>
  {/if}
</PaletteDialog>
