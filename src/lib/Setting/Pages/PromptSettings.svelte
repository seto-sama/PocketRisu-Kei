<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity'
  import { PlusIcon, TriangleAlertIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import PromptDataItem from 'src/lib/UI/PromptDataItem.svelte'
  import { tokenizePreset, type PromptItem } from 'src/ts/process/prompt'
  import { templateCheck, type TemplateWarning } from 'src/ts/process/templates/templateCheck'
  import { DBState } from 'src/ts/stores.svelte'
  import { deletePromptBlockWithUndo } from 'src/ts/settingsUndo'
  import { getAbortSignal, onDestroy, onMount } from 'svelte'
  import SortableList from '../../UI/components/SortableList.svelte'
  import IconButton from '../../UI/components/IconButton.svelte'
  import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
  import ActionBar from '../../UI/components/ActionBar.svelte'
  import Alert from '../../UI/components/Alert.svelte'
  import Help from '../../Others/Help.svelte'
  const warns: TemplateWarning[] = $derived(templateCheck(DBState.db))
  let tokens = $state(0)
  let rawTokens = $state(0)
  const openedItems = new SvelteSet<PromptItem>()

  async function executeTokenize(prest: PromptItem[], signal: AbortSignal) {
    const [parsed, raw] = await Promise.all([tokenizePreset(prest), tokenizePreset(prest, 'raw')])
    if (signal.aborted) return
    tokens = parsed
    rawTokens = raw
  }

  function warningText(warning: TemplateWarning): string {
    if (warning.kind === 'missingChatEnd') return language.promptTemplateWarnings.missingChatEnd
    if (warning.kind === 'unconnectedChatRanges') {
      return language.promptTemplateWarnings.unconnectedChatRanges(warning.ranges.join(', '))
    }
    const item = language.formating[warning.item]
    return warning.kind === 'missing'
      ? language.promptTemplateWarnings.missing(item)
      : language.promptTemplateWarnings.multiple(item)
  }
  $effect.pre(() => {
    // Snapshot synchronously so every block is tracked, not just those read before the first await.
    executeTokenize($state.snapshot(DBState.db.promptTemplate), getAbortSignal())
  })
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey && e.altKey && e.key === 'o') {
      const openAll = openedItems.size !== DBState.db.promptTemplate.length
      openedItems.clear()
      if (openAll) {
        for (const item of DBState.db.promptTemplate) openedItems.add(item)
      }
    }
  }
  onMount(() => {
    document.addEventListener('keydown', handleKeyDown)
  })
  onDestroy(() => {
    document.removeEventListener('keydown', handleKeyDown)
  })
</script>

{#if warns.length > 0}
  <Alert variant="destructive" className="mt-4">
    {#snippet icon()}<TriangleAlertIcon />{/snippet}
    {#snippet title()}{language.promptTemplateWarnings.title}{/snippet}
    <ul class="m-0 list-disc space-y-1 pl-4">
      {#each warns as warn}
        <li>{warningText(warn)}</li>
      {/each}
    </ul>
  </Alert>
{/if}

<SortableList
  className="contain w-full max-w-full mt-4 flex flex-col"
  draggable="[data-risu-idx]"
  dataAttribute="data-risu-idx"
  handle="[data-disclosure-toggle]"
  onReorder={orderedKeys => {
    const templates = [...DBState.db.promptTemplate]
    DBState.db.promptTemplate = orderedKeys
      .map(key => templates[Number.parseInt(key, 10)])
      .filter((item): item is PromptItem => !!item)
  }}
>
  {#if DBState.db.promptTemplate.length === 0}
    <div class="text-subtext">No Format</div>
  {/if}
  {#each DBState.db.promptTemplate as prompt, originalIndex}
    <PromptDataItem
      bind:promptItem={DBState.db.promptTemplate[originalIndex]}
      isOpened={openedItems.has(prompt)}
      onToggle={() => {
        if (!openedItems.delete(prompt)) openedItems.add(prompt)
      }}
      currentIndex={originalIndex}
      onRemove={() => {
        if (deletePromptBlockWithUndo(originalIndex)) openedItems.delete(prompt)
      }}
    />
  {/each}
</SortableList>

<ActionBar mode="footer" className="justify-between">
  <IconButtonGroup>
    <IconButton
      size="lg"
      onclick={() => {
        const value = DBState.db.promptTemplate
        value.push({
          type: 'plain',
          text: '',
          role: 'system',
          type2: 'normal',
        })
        DBState.db.promptTemplate = value
      }}
    >
      <PlusIcon />
    </IconButton>
  </IconButtonGroup>
  <span class="flex items-center text-sm text-subtext">
    {tokens}({rawTokens}) {language.tokens}
    <Help key="promptTemplateTokens" name={language.tokens} />
  </span>
</ActionBar>
