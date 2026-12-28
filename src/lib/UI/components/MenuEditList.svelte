<script lang="ts" generics="Key extends string">
  import type { Snippet } from 'svelte'
  import { isSidebarMenuDivider } from 'src/ts/sidebarMenuOrder'
  import { Item } from './dropdown-menu'
  import SortableList from './SortableList.svelte'

  interface Props {
    keys: Key[]
    hidden: string[]
    item: Snippet<[Key]>
    onReorder: (keys: Key[]) => void
    onHiddenChange: (hidden: string[]) => void
  }
  let { keys, hidden, item, onReorder, onHiddenChange }: Props = $props()

  function toggle(key: Key) {
    onHiddenChange(hidden.includes(key) ? hidden.filter(other => other !== key) : [...hidden, key])
  }
</script>

<SortableList onReorder={ordered => onReorder(ordered as Key[])}>
  {#each keys as key (key)}
    {#if isSidebarMenuDivider(key)}
      <div
        class="flex cursor-pointer items-center gap-2 px-2 py-1.5 text-xs text-subtext select-none"
        role="presentation"
        data-sortable-key={key}
        oncontextmenu={event => event.preventDefault()}
      >
        <span class="h-px min-w-3 flex-1 bg-selected"></span>
        {@render item(key)}
        <span class="h-px min-w-3 flex-1 bg-selected"></span>
      </div>
    {:else}
      {const shown = $derived(!hidden.includes(key))}
      <!-- Releasing a press from elsewhere would also select an item. -->
      <Item
        closeOnSelect={false}
        data-sortable-key={key}
        class="hover:bg-selected"
        onpointerup={event => event.preventDefault()}
        oncontextmenu={event => event.preventDefault()}
        onSelect={() => toggle(key)}
      >
        {#snippet child({ props })}
          <div {...props} role="menuitemcheckbox" aria-checked={shown}>
            <span class={['flex items-center gap-2', { 'text-subtext': !shown }]}>
              {@render item(key)}
            </span>
          </div>
        {/snippet}
      </Item>
    {/if}
  {/each}
</SortableList>
