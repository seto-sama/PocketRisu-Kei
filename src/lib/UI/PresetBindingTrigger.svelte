<script lang="ts">
  import PresetHeader from './components/PresetHeader.svelte'
  import Button from './components/Button.svelte'
  import { contextAction } from 'src/ts/gui/longtouch'

  interface Props {
    label: string
    activeName: string
    state: 'selected' | 'empty' | 'warning'
    compact?: boolean
    disabled?: boolean
    onOpen: () => void
    onEdit?: () => void
  }
  let { label, activeName, state, compact = false, disabled = false, onOpen, onEdit }: Props = $props()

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
    className={`@container w-full min-w-0 justify-start ${className}`}
    {disabled}
    onclick={onOpen}
    {@attach onEdit && contextAction(handleContextMenu)}
  >
    <span class="line-clamp-2 grow text-left text-sm leading-tight whitespace-normal wrap-anywhere @max-[7rem]:text-xs">
      {activeName}
    </span>
  </Button>
{/if}
