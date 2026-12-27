<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte'
  import { ArrowLeftIcon, BotIcon, HistoryIcon, MenuIcon, SettingsIcon, SquarePenIcon, XIcon } from '@lucide/svelte'
  import { mergeProps } from 'bits-ui'
  import { language } from 'src/lang'
  import { overlayLayerMinimum } from 'src/ts/gui/overlayStack'
  import * as DropdownMenu from '../UI/components/dropdown-menu'
  import Tooltip from '../UI/components/Tooltip.svelte'
  import IconButton from '../UI/components/IconButton.svelte'

  let {
    open = $bindable(false),
    fullscreen,
    modelName,
    onNewSession,
    usage,
    settings,
    history,
    children,
  }: {
    open: boolean
    fullscreen: boolean
    modelName: string
    onNewSession?: () => void
    usage?: Snippet
    settings: Snippet
    history: Snippet<[() => void]>
    children: Snippet<[() => void]>
  } = $props()

  let panel = $state<HTMLElement>()
  let page = $state<'settings' | 'history'>()
  let position = $state<{ x: number; y: number }>()
  let drag: { id: number; x: number; y: number; left: number; top: number } | undefined
  let moved = false
  let expanded = $state(true)
  let composerTop = $state<number>()

  $effect(() => {
    if (!open) page = undefined
    if (!open || fullscreen) expanded = true
    if (fullscreen) panel?.focus({ preventScroll: true })
  })
  $effect(() => {
    if (open) composerTop = untrack(() => document.querySelector('[data-chat-composer]')?.getBoundingClientRect().top)
  })

  function start(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (!event.isPrimary || event.button !== 0) return
    moved = false
    const { left, top } = panel.getBoundingClientRect()
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!moved && Math.hypot(dx, dy) < 5) return
    moved = true
    position = { x: drag.left + dx, y: drag.top + dy }
  }

  function toggle(event: MouseEvent) {
    if (event.detail && moved) return
    if (expanded && !position) {
      const { left, top } = panel.getBoundingClientRect()
      position = { x: left, y: top }
    }
    expanded = !expanded
  }

  async function show(next?: typeof page) {
    page = next
    await tick()
    panel?.querySelector<HTMLButtonElement>(next ? 'header button' : '[data-slot="dropdown-menu-trigger"]')?.focus()
  }
</script>

{#if open}
  <aside
    bind:this={panel}
    role={fullscreen ? 'dialog' : undefined}
    aria-modal={fullscreen || undefined}
    tabindex={fullscreen ? -1 : undefined}
    aria-label={language.assistant.title}
    class={[
      'fixed left-0 top-0 flex flex-col overflow-hidden bg-darkbg text-maintext outline-none',
      fullscreen ? 'inset-0 h-dvh w-full' : 'assistant-window rounded-xl border border-darkborderc shadow-2xl',
      { expanded: expanded && !fullscreen },
    ]}
    style:z-index={overlayLayerMinimum - 1}
    style:--x={position ? position.x + 'px' : 'calc(100dvw - 100% - 1rem)'}
    style:--y={position
      ? position.y + 'px'
      : composerTop === undefined
        ? 'calc(100dvh - 100% - 1rem)'
        : `calc(${composerTop}px - 100% - 0.5rem)`}
  >
    <header
      class={[
        'flex h-11 shrink-0 items-center gap-2 border-darkborderc bg-darkbutton px-2 text-sm font-semibold',
        { 'border-b': expanded },
      ]}
    >
      {#if page && expanded}
        <IconButton
          data-risu-dialog-close={fullscreen || undefined}
          icon={ArrowLeftIcon}
          title={language.assistant.backToChat}
          onclick={() => show()}
        />
      {/if}
      {#snippet title()}
        {#if !page || !expanded}
          <span class="grid size-6 shrink-0 place-items-center"><BotIcon size={18} /></span>
        {/if}
        <span class="shrink-0">
          {page === 'settings'
            ? language.assistant.settings
            : page === 'history'
              ? language.assistant.previousSessions
              : language.assistant.title}
        </span>
        {#if !page && expanded}
          <span class="truncate text-xs font-normal text-subtext">{modelName}</span>
        {/if}
      {/snippet}
      {#if fullscreen}
        <h2 class="flex min-w-0 flex-1 items-center gap-2">{@render title()}</h2>
      {:else}
        <Tooltip size="compact">
          {#snippet trigger(props)}
            <button
              {...mergeProps(props, { onpointerdown: start, onpointermove: move, onclick: toggle })}
              type="button"
              class={[
                'flex h-full min-w-0 cursor-grab touch-none select-none items-center gap-2 active:cursor-grabbing',
                { 'flex-1': expanded },
              ]}
              aria-label={expanded ? language.assistant.collapse : language.assistant.expand}
              aria-expanded={expanded}
              onlostpointercapture={() => (drag = undefined)}
            >
              {@render title()}
            </button>
          {/snippet}
          {language.assistant.move}
        </Tooltip>
      {/if}
      {@render usage?.()}
      {#if !page && expanded}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <IconButton {...props} icon={MenuIcon} title={language.menu} />
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            <DropdownMenu.Item onSelect={() => show('history')}>
              <HistoryIcon />{language.assistant.previousSessions}
            </DropdownMenu.Item>
            <DropdownMenu.Item disabled={!onNewSession} onSelect={onNewSession}>
              <SquarePenIcon />{language.assistant.newSession}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => show('settings')}>
              <SettingsIcon />{language.settings}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
      <IconButton
        data-risu-dialog-close={(fullscreen && !page) || undefined}
        icon={XIcon}
        title={language.close}
        onclick={() => (open = false)}
      />
    </header>
    <div class="relative min-h-0 flex-1" hidden={!expanded}>
      <div class="flex h-full flex-col" inert={!!page}>
        {@render children(() => show('settings'))}
      </div>
      {#if page}
        <div class="absolute inset-0 flex flex-col gap-4 overflow-y-auto overscroll-contain bg-darkbg p-4 text-sm">
          {#if page === 'settings'}{@render settings()}{:else}{@render history(() => show())}{/if}
        </div>
      {/if}
    </div>
  </aside>
{/if}

<style>
  .assistant-window {
    max-width: calc(100dvw - 1rem);
    transform: translate(
      clamp(0.5rem, var(--x), 100dvw - 100% - 0.5rem),
      clamp(0.5rem, var(--y), 100dvh - 100% - 0.5rem)
    );
  }

  .expanded {
    width: 30rem;
    height: min(44rem, 85dvh);
  }
</style>
