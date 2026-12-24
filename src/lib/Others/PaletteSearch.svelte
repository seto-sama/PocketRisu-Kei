<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Command } from 'bits-ui'
  import { ArrowLeftIcon, SearchIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { registerTextEntryEscapeHandler } from 'src/ts/gui/escapeKey'
  import { isMobile } from 'src/ts/platform'
  import IconButton from '../UI/components/IconButton.svelte'

  interface Props {
    'data-kei-clipboard-picker'?: boolean
    label: string
    placeholder: string
    query: string
    highlightedId: string
    onBack?: () => void
    onClose: () => void
    onkeydown?: (event: KeyboardEvent) => void
    actions?: Snippet
    children: Snippet
  }

  let {
    label,
    placeholder,
    query = $bindable(),
    highlightedId = $bindable(),
    onBack,
    onClose,
    onkeydown,
    actions,
    children,
    ...attributes
  }: Props = $props()
  let input = $state<HTMLElement | null>(null)
  let root = $state<HTMLElement | null>(null)

  $effect(() => {
    void placeholder
    if (!input || !root) return
    // Focusing the input would open the on-screen keyboard.
    ;(isMobile ? root : input).focus()
    return registerTextEntryEscapeHandler(input, () => {
      onClose()
      return true
    })
  })
</script>

<Command.Root
  {...attributes}
  bind:ref={root}
  shouldFilter={false}
  loop
  bind:value={highlightedId}
  {label}
  class="relative flex min-h-0 flex-1 flex-col outline-none"
>
  <div class="flex h-14 shrink-0 items-center gap-3 border-b border-darkborderc/50 px-4">
    {#if onBack}
      <IconButton icon={ArrowLeftIcon} aria-label={language.serverDrive.back} onclick={onBack} />
    {:else}
      <SearchIcon size={20} class="mx-1 shrink-0 text-subtext" />
    {/if}
    <Command.Input
      bind:ref={input}
      bind:value={query}
      class="min-w-0 flex-1 bg-transparent text-base text-maintext outline-none placeholder:text-subtext"
      {placeholder}
      aria-label={placeholder}
      onkeydown={event => {
        if (event.isComposing) return
        if (event.key === 'Backspace' && !query && onBack) onBack()
        else onkeydown?.(event)
      }}
    />
    {@render actions?.()}
  </div>
  {@render children()}
</Command.Root>
