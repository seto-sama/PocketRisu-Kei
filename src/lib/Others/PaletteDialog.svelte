<script lang="ts">
  import type { Snippet } from 'svelte'
  import { getFileSrc } from 'src/ts/globalApi.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  import Dialog from '../UI/components/Dialog.svelte'

  interface Props {
    open: boolean
    ariaLabel: string
    onCloseAutoFocus: (event: Event) => void
    children: Snippet
  }

  let { open = $bindable(), ariaLabel, onCloseAutoFocus, children }: Props = $props()
  const appearance = $derived(DBState.db.commandPalette)
  const surfaceStyle = $derived(
    `background-color: color-mix(in srgb, var(--risu-theme-darkbg) ${appearance.panelOpacity}%, transparent);` +
      `-webkit-backdrop-filter: blur(${appearance.backdropBlur}px); backdrop-filter: blur(${appearance.backdropBlur}px);` +
      (appearance.background
        ? '--color-subtext: color-mix(in srgb, var(--risu-theme-maintext) 75%, transparent);'
        : ''),
  )
</script>

<Dialog
  bind:open
  size="lg"
  closable={false}
  {ariaLabel}
  onOpenAutoFocus={event => event.preventDefault()}
  {onCloseAutoFocus}
  overlayClass="bg-themeblack/25!"
  contentClass="top-[10dvh]! h-[min(32rem,76dvh)] translate-y-0 gap-0 overflow-hidden rounded-xl p-0"
  contentStyle={surfaceStyle}
  bodyClass="flex min-h-0 flex-1 flex-col"
>
  {#if appearance.background}
    {#await getFileSrc(appearance.background) then src}
      <div class="pointer-events-none absolute inset-0 overflow-hidden" style:opacity="{appearance.backgroundOpacity}%">
        <img
          {src}
          alt=""
          class="absolute max-w-none object-cover"
          style:inset="-{appearance.backgroundBlur * 2}px"
          style:width="calc(100% + {appearance.backgroundBlur * 4}px)"
          style:height="calc(100% + {appearance.backgroundBlur * 4}px)"
          style:filter={appearance.backgroundBlur ? `blur(${appearance.backgroundBlur}px)` : undefined}
        />
      </div>
    {/await}
  {/if}

  {@render children()}
</Dialog>
