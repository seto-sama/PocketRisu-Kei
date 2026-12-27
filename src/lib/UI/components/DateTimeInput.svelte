<script lang="ts">
  import { getClock, toDateTimeInput } from 'src/ts/util/dateTime'
  import WheelPickerPopover from './WheelPickerPopover.svelte'

  type DateParts = { year: number; month: number; day: number; period: number; hour: number; minute: number }
  type DatePart = keyof DateParts

  interface Props {
    value?: string
    className?: string
    onchange?: () => void
  }
  let { value = $bindable(''), className = '', onchange }: Props = $props()
  const segments: DatePart[] = ['year', 'month', 'day', 'period', 'hour', 'minute']
  const periods = [0, 12].map(
    hour =>
      getClock()
        .formatToParts(new Date(2020, 0, 1, hour))
        .find(part => part.type === 'dayPeriod').value,
  )
  const YEAR_RANGE = 100
  const YEAR_CONTEXT = 20
  const pad = (number: number) => String(number).padStart(2, '0')

  function parseValue(input: string): DateParts {
    const source = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input) ? input : toDateTimeInput(Date.now())
    const [year, month, day, hour, minute] = source.split(/\D/).map(Number)
    return { year, month, day, period: Number(hour >= 12), hour: hour % 12 || 12, minute }
  }

  function serialize(parts: DateParts): string {
    const hour = (parts.hour % 12) + parts.period * 12
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(hour)}:${pad(parts.minute)}`
  }

  function label(part: DatePart, value: number) {
    if (part === 'period') return periods[value]
    return part === 'hour' ? String(value) : pad(value)
  }

  function daysInMonth(year: number, month: number): number {
    return new Date(year, month, 0).getDate()
  }
  let parts = $state(parseValue(value))
  let openPart = $state<DatePart | null>(null)
  let trigger = $state<HTMLDivElement>()
  let segmentTrigger = $state<HTMLButtonElement>()

  function valuesFor(part: DatePart): number[] {
    if (part === 'year') {
      const current = new Date().getFullYear()
      const start = Math.min(current - YEAR_RANGE, parts.year - YEAR_CONTEXT)
      const end = Math.max(current + YEAR_RANGE, parts.year + YEAR_CONTEXT)
      return Array.from({ length: end - start + 1 }, (_, index) => start + index)
    }
    if (part === 'month' || part === 'hour') return Array.from({ length: 12 }, (_, index) => index + 1)
    if (part === 'day') return Array.from({ length: daysInMonth(parts.year, parts.month) }, (_, index) => index + 1)
    return Array.from({ length: part === 'period' ? 2 : 60 }, (_, index) => index)
  }

  const openOptions = $derived(
    openPart ? valuesFor(openPart).map(value => ({ value, label: label(openPart, value) })) : [],
  )

  function commit(part: DatePart, number: number) {
    const next = { ...parts, [part]: number }
    next.day = Math.min(next.day, daysInMonth(next.year, next.month))
    parts = next
    const nextValue = serialize(next)
    if (nextValue !== value) {
      value = nextValue
      onchange?.()
    }
  }

  function open(part: DatePart, anchor: HTMLButtonElement) {
    if (openPart === part) {
      close()
      return
    }
    segmentTrigger = anchor
    openPart = part
  }

  function close() {
    openPart = null
    segmentTrigger = undefined
  }

  function selectAndClose(part: DatePart, number: number) {
    commit(part, number)
    close()
  }

  function handleSegmentKeydown(event: KeyboardEvent, part: DatePart) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open(part, event.currentTarget as HTMLButtonElement)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const values = valuesFor(part)
      const index = values.indexOf(parts[part])
      const offset = event.key === 'ArrowUp' ? -1 : 1
      commit(part, values[Math.max(0, Math.min(values.length - 1, index + offset))])
    }
  }
  $effect(() => {
    const external = value
    if (!openPart && serialize(parts) !== external) parts = parseValue(external)
  })
</script>

<div
  bind:this={trigger}
  class="risu-field-border datetime-field flex h-8 min-h-8 w-full min-w-0 items-center rounded-md px-[3px]
           text-sm text-maintext tabular-nums select-none {className}"
>
  {#each segments as part (part)}
    {#if part === 'month' || part === 'day'}
      <span>-</span>
    {:else if part === 'period'}
      <span class="datetime-group-gap" aria-hidden="true"></span>
    {:else if part === 'minute'}
      <span>:</span>
    {/if}
    <button
      type="button"
      class={[
        'segment',
        { 'segment-period': part === 'period', 'segment-year': part === 'year', active: openPart === part },
      ]}
      onclick={event => open(part, event.currentTarget)}
      onkeydown={event => handleSegmentKeydown(event, part)}
      aria-label={part === 'period' ? periods.join('/') : part}
    >
      {label(part, parts[part])}
    </button>
  {/each}
</div>

{#if openPart}
  <WheelPickerPopover
    trigger={segmentTrigger}
    interactionRoot={trigger}
    options={openOptions}
    selectedValue={parts[openPart]}
    visibleItems={openPart === 'period' ? 3 : 5}
    inlinePadding={4}
    onSelect={optionValue => selectAndClose(openPart!, Number(optionValue))}
    onClose={close}
  />
{/if}

<style>
  .datetime-field:focus-within {
    border-color: var(--risu-theme-darkborderc);
  }

  .segment {
    flex: 1 1 0;
    min-width: 0;
    border-radius: var(--radius-sm);
    padding: 0.125rem 0.1rem;
    cursor: pointer;
    line-height: 1.25rem;
  }

  .segment-year {
    flex-grow: 1.6;
  }

  .segment-period {
    flex-grow: 1.25;
  }

  .datetime-group-gap {
    flex: 0 0 0.25rem;
  }

  .segment:hover,
  .segment:focus-visible,
  .segment.active {
    background: var(--risu-theme-selected);
    outline: none;
  }
</style>
