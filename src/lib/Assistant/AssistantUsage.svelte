<script lang="ts">
  import { getCurrentLocale, language } from 'src/lang'
  import type { UsageWindow } from 'src/ts/assistant/assistantClient.svelte'
  import { formatRelative } from 'src/ts/util/dateTime'
  import Tooltip from '../UI/components/Tooltip.svelte'

  let { usage }: { usage: UsageWindow[] } = $props()

  const FULL = ['M10 2a8 8 0 0 1 0 16a8 8 0 0 1 0-16']
  const HALVES = ['M2.035 9.25A8 8 0 0 1 17.965 9.25', 'M2.035 10.75A8 8 0 0 0 17.965 10.75']
  const arcs = $derived(usage.length > 1 ? HALVES : FULL)

  const UNITS = [
    ['week', 10_080],
    ['day', 1440],
    ['hour', 60],
    ['minute', 1],
  ] as const

  function describe({ remaining, minutes, resetsAt }: UsageWindow) {
    const [unit, size] = UNITS.find(([, size]) => minutes % size === 0)
    const period = new Intl.NumberFormat(getCurrentLocale(), { style: 'unit', unit, unitDisplay: 'long' })
    const reset = language.assistant.usageReset(formatRelative(resetsAt))
    return `${period.format(minutes / size)} ${remaining}% · ${reset}`
  }

  const color = (remaining: number) =>
    remaining <= 10 ? 'text-danger' : remaining <= 25 ? 'text-warning' : 'text-primary'
</script>

<Tooltip clickToOpen>
  {#snippet trigger(props)}
    <button
      {...props}
      type="button"
      data-risu-help
      class="grid size-6 shrink-0 cursor-help place-items-center"
      aria-label={`ChatGPT ${language.remainingQuota}: ${usage.map(describe).join(', ')}`}
    >
      <svg viewBox="0 0 20 20" class="size-4.5" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true">
        {#each usage as { remaining }, i (i)}
          <path d={arcs[i]} class="text-darkborderc" />
          <path d={arcs[i]} class={color(remaining)} pathLength="100" stroke-dasharray="{remaining} 100" />
        {/each}
      </svg>
    </button>
  {/snippet}
  <p class="font-medium">ChatGPT {language.remainingQuota}</p>
  {#each usage as window, i (i)}
    <p>{describe(window)}</p>
  {/each}
</Tooltip>
