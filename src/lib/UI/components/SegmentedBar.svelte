<script lang="ts">
  import Tooltip from './Tooltip.svelte'

  interface Props {
    segments: { label: string; color: string; size: number }[]
    total: number
    format: (size: number) => string
    ariaLabel?: string
    className?: string
  }
  let { segments, total, format, ariaLabel, className = '' }: Props = $props()
</script>

<div
  class={`flex h-7 overflow-hidden rounded-md border border-darkborderc bg-lightbg ${className}`}
  role="group"
  aria-label={ariaLabel}
>
  {#each segments as segment, index (index)}
    <Tooltip>
      {#snippet trigger(props)}
        <div
          {...props}
          class={segment.color + ' cursor-help'}
          style:width={((segment.size / total) * 100).toFixed(3) + '%'}
        ></div>
      {/snippet}
      <div class="font-medium">{segment.label}</div>
      <div class="text-subtext tabular-nums">{format(segment.size)}</div>
    </Tooltip>
  {/each}
</div>
