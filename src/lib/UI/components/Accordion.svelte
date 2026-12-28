<script lang="ts">
  import { Collapsible } from 'bits-ui'
  import { ChevronDownIcon } from '@lucide/svelte'
  import { cn } from 'src/lib/utils'
  import type { Snippet } from 'svelte'

  interface Props {
    name?: string
    open?: boolean
    extras?: Snippet
    children?: Snippet
    class?: string
  }
  let { name = '', open = $bindable(false), extras, children, class: className = '' }: Props = $props()
  const triggerBase =
    'risu-accordion-head h-10 inline-flex items-center gap-2 border border-transparent text-base font-medium text-left '
</script>

{#snippet chevron()}
  <ChevronDownIcon size={16} class={cn('shrink-0 transition-transform duration-150', open && 'rotate-180')} />
{/snippet}

<Collapsible.Root bind:open class={cn('border border-darkborderc rounded-md overflow-hidden', className)}>
  <div class="flex items-stretch transition-colors risu-interactive-surface">
    {#if extras}
      <Collapsible.Trigger class={cn(triggerBase, 'min-w-0 pl-3 pr-0')}>
        <span class="truncate">{name}</span>
      </Collapsible.Trigger>
      <div class="pl-1 flex items-center shrink-0 [&_[data-risu-help]]:ml-0">
        {@render extras()}
      </div>
      <Collapsible.Trigger aria-label={name} class="h-10 min-w-8 flex flex-1 items-center justify-end pl-2 pr-3">
        {@render chevron()}
      </Collapsible.Trigger>
    {:else}
      <Collapsible.Trigger class={cn(triggerBase, 'flex-1 min-w-0 justify-between px-3')}>
        <span class="flex-1 truncate">{name}</span>
        {@render chevron()}
      </Collapsible.Trigger>
    {/if}
  </div>
  <Collapsible.Content>
    <div class="risu-accordion-body border-t border-darkborderc p-2">
      {@render children?.()}
    </div>
  </Collapsible.Content>
</Collapsible.Root>
