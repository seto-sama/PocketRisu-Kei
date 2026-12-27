<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity'
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import { language } from 'src/lang'
  import { editListsWithUndo } from 'src/ts/listUndo'
  import type { customscript } from 'src/ts/storage/database.svelte'
  import RegexData from './RegexData.svelte'
  import SortableList from '../../UI/components/SortableList.svelte'
  import DisclosureList from '../../UI/components/DisclosureList.svelte'
  import type { IconButtonSize } from '../../UI/components/IconButton.svelte'
  import {
    groupRegexScripts,
    removeRegexScriptGroup,
    reorderRegexScriptGroups,
    syncRegexScriptGroup,
    toggleRegexScriptType,
    type RegexScriptGroup,
  } from 'src/ts/process/regexScriptGroups'
  interface Props {
    value?: customscript[]
    embedded?: boolean
    search?: string
    actionIconSize?: IconButtonSize
  }
  let { value = $bindable([]), embedded = false, search = '', actionIconSize = 'default' }: Props = $props()
  const openedScripts = new SvelteSet<customscript>()
  let scriptGroups = $derived(groupRegexScripts(value))
  $effect(() => {
    if (value.length === 0) openedScripts.clear()
  })
  function matchesSearch(group: RegexScriptGroup) {
    const needle = search.trim().toLowerCase()
    if (!needle) return true
    const primary = group.scripts[0]
    return [primary.comment, primary.in, primary.out, ...group.scripts.map(script => script.type)].some(value =>
      String(value ?? '')
        .toLowerCase()
        .includes(needle),
    )
  }
</script>

<DisclosureList className={embedded ? '' : 'mt-2'}>
  {#if scriptGroups.length === 0 || !scriptGroups.some(matchesSearch)}
    {#if search.trim()}
      <EmptyState layout="section" />
    {:else}
      <EmptyState title={language.noRegexScripts} description="" layout="inline" />
    {/if}
  {/if}
  <SortableList
    className="w-full"
    draggable="[data-risu-idx]"
    dataAttribute="data-risu-idx"
    handle="[data-disclosure-toggle]"
    disabled={!!search.trim()}
    onReorder={indexes => {
      // A sync during the drag may have changed the groups.
      const unchanged =
        indexes.length === scriptGroups.length &&
        scriptGroups.every(group => indexes.includes(String(group.indexes[0])))
      if (unchanged) value = reorderRegexScriptGroups(scriptGroups, indexes.map(Number))
    }}
  >
    {#each scriptGroups as group}
      {const customscript = $derived(group.scripts[0])}
      {#if matchesSearch(group)}
        <RegexData
          {embedded}
          {actionIconSize}
          idx={group.indexes[0]}
          value={customscript}
          selectedTypes={group.scripts.map(script => script.type)}
          isOpen={openedScripts.has(customscript)}
          onSharedChange={() => {
            syncRegexScriptGroup(group)
            value = [...value]
          }}
          onToggleType={type => {
            value = toggleRegexScriptType(value, group, type)
          }}
          onOpen={() => {
            openedScripts.add(customscript)
          }}
          onClose={() => {
            openedScripts.delete(customscript)
          }}
          onRemove={() => {
            void editListsWithUndo(
              [value],
              () => {
                openedScripts.delete(customscript)
                value = removeRegexScriptGroup(value, group)
              },
              language.regexScriptDeleted,
              language.deleteConfirm(customscript.comment),
            )
          }}
        />
      {/if}
    {/each}
  </SortableList>
</DisclosureList>
