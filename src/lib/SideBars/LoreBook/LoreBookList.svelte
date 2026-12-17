<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity'
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import { language } from 'src/lang'
  import { type loreBook } from 'src/ts/storage/database.svelte'
  import LoreBookData from './LoreBookData.svelte'
  import Sortable from 'sortablejs/modular/sortable.core.esm.js'
  import { sortableOptions } from 'src/ts/util'
  import { getAnimationDuration } from 'src/ts/gui/animation'
  import { createEntityId } from 'src/ts/id'
  import DisclosureList from '../../UI/components/DisclosureList.svelte'
  import { restoreSortableDragOrigin, type SortableDragOrigin } from '../../UI/components/SortableList.svelte'
  import { reorderLoreBooks } from './lorebookDrag'

  interface Props {
    externalLoreBooks: loreBook[]
    showFolder?: string
    moduleMode?: boolean
    openedRefs?: SvelteSet<loreBook>
  }
  let {
    externalLoreBooks = $bindable(),
    showFolder = '',
    moduleMode = false,
    openedRefs = new SvelteSet<loreBook>(),
  }: Props = $props()
  let ele: HTMLDivElement = $state()
  let sorted = $state(0)
  const idgroup = 'a' + createEntityId()
  $effect(() => {
    if (!ele) return
    let dragOrigin: SortableDragOrigin | null = null
    const sortable = Sortable.create(ele, {
      ...sortableOptions,
      group: 'lorebook',
      draggable: '[data-risu-idx]:not([data-risu-hidden])',
      filter: undefined,
      onMove: event => !(event.dragged.dataset.loreMode === 'folder' && event.to.dataset.showFolder),
      handle: '[data-disclosure-toggle]',
      swapThreshold: 0.9,
      animation: getAnimationDuration(150),
      chosenClass: 'risu-chosen-item',
      dragClass: 'risu-drag-item',
      ghostClass: 'risu-ghost-item',
      onStart: event => {
        dragOrigin = { item: event.item, parent: event.from, nextSibling: event.item.nextSibling }
      },
      onEnd: evt => {
        if (evt.oldIndex === evt.newIndex && evt.from === evt.to) {
          dragOrigin = null
          return
        }
        const newArray = reorderLoreBooks(evt.to, evt.item, externalLoreBooks)
        restoreSortableDragOrigin(dragOrigin)
        dragOrigin = null
        if (!newArray) return
        externalLoreBooks.splice(0, externalLoreBooks.length, ...newArray)
        // Rebind the list after Svelte renders its new rows.
        sorted += 1
      },
    })
    return () => {
      sortable.destroy()
      dragOrigin = null
    }
  })
  const isVisible = (book: loreBook) => (!showFolder && !book.folder) || showFolder === book.folder
  const lastVisibleItem = $derived(externalLoreBooks.findLast(isVisible))

  function removeBook(book: loreBook) {
    openedRefs.delete(book)
    if (book.mode === 'folder') {
      const remaining = externalLoreBooks.filter(item => {
        if (item !== book && item.folder !== book.key) return true
        openedRefs.delete(item)
        return false
      })
      externalLoreBooks.splice(0, externalLoreBooks.length, ...remaining)
    } else {
      const idx = externalLoreBooks.indexOf(book)
      if (idx !== -1) externalLoreBooks.splice(idx, 1)
    }
  }
</script>

{#key sorted}
  <DisclosureList
    appearance="row"
    className="{moduleMode || showFolder ? '' : 'mt-1'} {showFolder ? 'risu-tree-list' : ''}"
    bind:element={ele}
    data-show-folder={showFolder || ''}
  >
    {#if !lastVisibleItem}
      <EmptyState
        title={showFolder ? language.lorebookFolderEmpty : language.noLorebook}
        description=""
        layout="inline"
      />
    {/if}
    {#each externalLoreBooks as book, i}
      {#if isVisible(book)}
        <LoreBookData
          {idgroup}
          bind:value={externalLoreBooks[i]}
          idx={i}
          {moduleMode}
          {openedRefs}
          isOpen={openedRefs.has(book)}
          isLastInContainer={book === lastVisibleItem}
          onRemove={() => removeBook(book)}
          onOpen={() => openedRefs.add(book)}
          onClose={() => openedRefs.delete(book)}
          bind:externalLoreBooks
        />
      {:else}
        <div data-risu-idx={i} data-risu-idgroup={idgroup} data-risu-hidden="true" style="display: none;"></div>
      {/if}
    {/each}
  </DisclosureList>
{/key}
