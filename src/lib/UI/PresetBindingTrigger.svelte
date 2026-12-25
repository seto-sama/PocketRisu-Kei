<script lang="ts">
  import PresetHeader from './components/PresetHeader.svelte'
  import Button from './components/Button.svelte'
  import { contextAction } from 'src/ts/gui/longtouch'

  interface Props {
    label: string
    activeName: string
    note?: string
    state: 'selected' | 'empty' | 'warning'
    compact?: boolean
    disabled?: boolean
    onOpen: () => void
    onEdit?: () => void
  }
  let { label, activeName, note, state, compact = false, disabled = false, onOpen, onEdit }: Props = $props()

  function handleContextMenu(event: MouseEvent) {
    if (disabled || !onEdit) return
    event.preventDefault()
    event.stopPropagation()
    onEdit()
  }
  const className = $derived(
    state === 'selected'
      ? 'border-selected text-maintext'
      : state === 'empty'
        ? 'text-subtext opacity-75 risu-interactive-reveal'
        : '',
  )
</script>

{#if compact}
  <PresetHeader
    compact
    {label}
    {activeName}
    onManage={onOpen}
    onContextMenu={onEdit ? handleContextMenu : undefined}
    {disabled}
    variant={state === 'warning' ? 'warning' : 'secondary'}
    {className}
  />
{:else}
  <Button
    variant={state === 'warning' ? 'warning' : 'default'}
    className={`w-full min-w-0 justify-start ${className}`}
    {disabled}
    onclick={onOpen}
    {@attach onEdit && contextAction(handleContextMenu)}
  >
    <!-- Side-by-side triggers are too narrow for a single line. -->
    <span
      class="grow truncate text-left wrap-anywhere in-data-paired:line-clamp-2 in-data-paired:text-xs in-data-paired:whitespace-normal"
    >
      {activeName}
      {#if note}<span class="text-xs opacity-60">({note})</span>{/if}
    </span>
  </Button>
{/if}
