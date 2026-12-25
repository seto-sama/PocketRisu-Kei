<script lang="ts">
  import type { Snippet } from 'svelte'
  import { cn } from 'src/lib/utils'
  import { language } from 'src/lang'
  import Help, { settingLinkClass, type SettingLink } from 'src/lib/Others/Help.svelte'

  interface Props {
    title?: string
    description?: string
    stacked?: boolean
    compact?: boolean
    helpKey?: keyof typeof language.help
    settingLink?: SettingLink
    className?: string
    settingId?: string
    control?: Snippet
  }
  let {
    title,
    description,
    stacked = false,
    compact = false,
    helpKey,
    settingLink,
    className = '',
    settingId,
    control,
  }: Props = $props()
  const [beforeLink, afterLink] = $derived(
    settingLink && description ? description.split('{{setting}}') : [description],
  )
  const helpIcon = $derived(compact && !!helpKey)
</script>

<div
  class={cn('py-3 border-t border-darkborderc', compact && !stacked && 'max-md:flex-wrap max-md:gap-y-2', className)}
  class:flex={!stacked}
  class:items-center={!stacked}
  class:justify-between={!stacked}
  class:gap-3={!stacked}
  data-setting-id={settingId}
>
  <div class="flex flex-col min-w-0">
    <span class="text-sm text-maintext">
      {title}{#if helpIcon}<span class="md:hidden"><Help key={helpKey!} name={title} {settingLink} /></span>{/if}
    </span>
    {#if description}
      <p class={cn('text-xs text-subtext mt-0.5 risu-plain-text', helpIcon && 'max-md:hidden')}>
        {beforeLink}{#if settingLink}<button type="button" class={settingLinkClass} onclick={settingLink.open}>
            {settingLink.label}
          </button>{afterLink}{/if}
      </p>
    {/if}
  </div>
  {#if stacked}
    <div class="mt-2">{@render control?.()}</div>
  {:else}
    <div class="flex items-center shrink-0 ml-auto">{@render control?.()}</div>
  {/if}
</div>
