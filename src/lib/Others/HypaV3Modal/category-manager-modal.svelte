<script lang="ts">
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { PlusIcon, XIcon, Trash2Icon, CheckIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import type { SearchState, FilterState } from './types'
  import { getCategoriesWithUnclassified } from './utils'
  import Dialog from '../../UI/components/Dialog.svelte'
  import Input from '../../UI/components/Input.svelte'
  import IconButton from '../../UI/components/IconButton.svelte'
  import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
  import InlineEditableName from '../../UI/components/InlineEditableName.svelte'
  import InlineRenameAction from '../../UI/components/InlineRenameAction.svelte'
  import { InlineEditableNameController } from 'src/lib/UI/components/InlineEditableNameController.svelte'

  interface Props {
    open: boolean
    searchState: SearchState
    filterState: FilterState
    onCategoryFilter: (categoryId: string) => void
  }
  let { open = $bindable(), searchState = $bindable(), filterState, onCategoryFilter }: Props = $props()
  const hypaV3Data = $derived(getCurrentChat().hypaV3Data)
  let newCategoryName = $state<string | null>(null)
  let categories = $derived(getCategoriesWithUnclassified(hypaV3Data.categories))

  function closeCategoryManager() {
    open = false
    newCategoryName = null
  }

  function addCategory() {
    hypaV3Data.categories = [...categories, { id: `cat_${Date.now()}`, name: newCategoryName }]
    newCategoryName = null
  }

  function updateCategory(id: string, name: string) {
    const trimmedName = name.trim()
    if (!trimmedName) return
    hypaV3Data.categories = hypaV3Data.categories.map(c => (c.id === id ? { ...c, name: trimmedName } : c))
  }

  function deleteCategory(id: string) {
    for (const summary of hypaV3Data.summaries) {
      if (summary.categoryId === id) summary.categoryId = undefined
    }
    hypaV3Data.categories = hypaV3Data.categories.filter(c => c.id !== id)
    if (filterState.selectedCategoryFilter === id) onCategoryFilter('all')
  }

  function selectCategory(categoryId: string) {
    onCategoryFilter(categoryId)
    if (searchState) {
      searchState.query = ''
      searchState.results = []
      searchState.currentResultIndex = -1
    }
    closeCategoryManager()
  }
</script>

<Dialog
  bind:open
  size="default"
  onOpenChange={open => {
    if (!open) newCategoryName = null
  }}
>
  {#snippet title()}{language.hypaV3Modal.categoryManager}{/snippet}
  <div class="flex justify-end">
    <IconButton title={language.add} onclick={() => (newCategoryName = '')} icon={PlusIcon} />
  </div>

  <div class="max-h-80 space-y-1 overflow-y-auto">
    <button
      class="flex min-h-11 w-full items-center gap-3 rounded-md border border-darkborderc px-3 py-1 text-left text-maintext transition-colors {filterState.selectedCategoryFilter ===
      'all'
        ? 'bg-selected'
        : 'bg-lightbg/50 risu-interactive-surface'}"
      onclick={() => selectCategory('all')}
    >
      <span class="flex-1 text-sm">{language.hypaV3Modal.allCategories} ({hypaV3Data.summaries.length})</span>
      <div class="h-6 w-12 shrink-0"></div>
    </button>

    {#each categories as category}
      {const renameController = $derived(new InlineEditableNameController())}
      {const count = $derived(hypaV3Data.summaries.filter(s => (s.categoryId || '') === category.id).length)}
      <div
        data-inline-rename-row
        class="flex min-h-11 items-center gap-3 rounded-md border border-darkborderc px-3 py-1 text-maintext transition-colors {filterState.selectedCategoryFilter ===
        category.id
          ? 'bg-selected'
          : 'bg-lightbg/50 risu-interactive-surface'}"
      >
        {#if newCategoryName !== null && category.id === ''}
          <Input
            className="h-8 min-h-8 flex-1 text-sm"
            bind:value={newCategoryName}
            placeholder={language.hypaV3Modal.categoryName}
          />
          <IconButtonGroup>
            <IconButton active activeColor="primary" onclick={addCategory}>
              <CheckIcon />
            </IconButton>
            <IconButton onclick={() => (newCategoryName = null)}>
              <XIcon />
            </IconButton>
          </IconButtonGroup>
        {:else}
          <InlineEditableName
            controller={renameController}
            value={category.name}
            label={`${category.name} (${count})`}
            disabled={category.id === ''}
            onActivate={() => selectCategory(category.id)}
            onCommit={value => updateCategory(category.id, value)}
          />
          {#if category.id !== ''}
            <IconButtonGroup>
              <InlineRenameAction controller={renameController} />
              <IconButton tone="destructive" onclick={() => deleteCategory(category.id)}>
                <Trash2Icon />
              </IconButton>
            </IconButtonGroup>
          {:else}
            <div class="h-6 w-12 shrink-0"></div>
          {/if}
        {/if}
      </div>
    {/each}

    {#if categories.length === 1 && newCategoryName === null}
      <EmptyState
        title={language.hypaV3Modal.noCategoriesYet}
        description={language.hypaV3Modal.addNewCategoryHint}
        layout="section"
      />
    {/if}
  </div>
</Dialog>
