<script lang="ts">
  import { getChatBoundPersona } from 'src/ts/chatBindingState'
  import { language } from '../../lang'
  import { getCharImage } from 'src/ts/characters'
  import { requestImmediateSave } from 'src/ts/storage/databaseSave.svelte'
  import {
    changeUserPersona,
    createUserPersona,
    deleteUserPersona,
    exportUserPersona,
    importUserPersona,
    moveUserPersona,
    saveUserPersona,
  } from 'src/ts/persona'
  import { DBState, uiState } from 'src/ts/stores.svelte'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { openSettings, SettingsRoute } from 'src/ts/routing'
  import PresetPickerLayout from '../UI/PresetPickerLayout.svelte'
  import PresetPickerActions from '../UI/PresetPickerActions.svelte'
  import InlineEditableName from '../UI/components/InlineEditableName.svelte'
  import AvatarFallback from '../UI/AvatarFallback.svelte'
  import { duplicateIndexedPreset } from 'src/ts/preset/indexedPresets'

  interface Props {
    open?: boolean
    onOpenChange?: (open: boolean) => void
    onSelect?: ((index: number) => void) | null
  }
  let { open = $bindable(true), onOpenChange, onSelect = null }: Props = $props()

  function close() {
    open = false
    onOpenChange?.(false)
  }
  let selectedFolder = $state('all')
  let searchQuery = $state('')
  const selectedPersonaIndex = $derived.by(() => {
    if (!onSelect) return DBState.db.selectedPersona
    const persona = getChatBoundPersona(DBState.db, getCurrentChat())
    return persona ? DBState.db.personas.indexOf(persona) : -1
  })

  function selectPersona(index: number) {
    if (onSelect) onSelect(index)
    else changeUserPersona(index)
    close()
  }

  function duplicatePersona(index: number) {
    saveUserPersona()
    if (!duplicateIndexedPreset(DBState.db, 'personas', index, language.copy)) return
    changeUserPersona(DBState.db.selectedPersona, 'noSave')
    onSelect?.(DBState.db.selectedPersona)
    void requestImmediateSave()
  }

  function createPersona() {
    createUserPersona()
    onSelect?.(DBState.db.selectedPersona)
    close()
  }

  async function deletePersona(index: number) {
    if (await deleteUserPersona(index)) onSelect?.(DBState.db.selectedPersona)
  }

  async function importPersona() {
    const previousLength = DBState.db.personas.length
    await importUserPersona()
    if (DBState.db.personas.length <= previousLength) return
    const importedIndex = DBState.db.personas.length - 1
    changeUserPersona(importedIndex)
    onSelect?.(importedIndex)
    void requestImmediateSave()
  }
</script>

<PresetPickerLayout
  title={language.persona}
  collection="personas"
  itemSearchTexts={DBState.db.personas.map(persona => `${persona.name ?? ''}\n${persona.note ?? ''}`)}
  searchPlaceholder={language.personaSearch}
  itemDragDataKey="personaIndex"
  bind:selectedFolder
  bind:searchQuery
  selectedItemIndex={selectedPersonaIndex}
  onSelectNone={onSelect ? () => selectPersona(-1) : undefined}
  noneSelected={selectedPersonaIndex < 0}
  onMoveItem={moveUserPersona}
  onSelectItem={selectPersona}
  onDuplicateItem={duplicatePersona}
  onExportItem={exportUserPersona}
  onDeleteItem={deletePersona}
  itemDeleteLabel={language.personaDeleteAction}
  bind:open
  {onOpenChange}
  configure={!uiState.settingsOpen
    ? () => {
        close()
        openSettings(SettingsRoute.Persona)
      }
    : undefined}
  itemRenameable
>
  {#snippet itemContent(index, renameController)}
    {const persona = $derived(DBState.db.personas[index])}
    <div class="mr-2 h-7 w-7 shrink-0 overflow-hidden rounded-md">
      {#if persona.icon && !DBState.db.hideAllImages}
        {#await getCharImage(persona.icon, 'css') then imageStyle}
          <div class="h-full w-full bg-cover bg-center" style={imageStyle}></div>
        {/await}
      {:else}
        <AvatarFallback className="h-full w-full" iconSize={16} />
      {/if}
    </div>
    <InlineEditableName
      controller={renameController}
      bind:value={DBState.db.personas[index].name}
      size="default"
      onActivate={() => selectPersona(index)}
      onValueChange={value => {
        if (index === DBState.db.selectedPersona) DBState.db.username = value
      }}
    >
      {#snippet display()}
        <span>{persona.name}</span>
        {#if persona.note}<span class="text-subtext"> / {persona.note}</span>{/if}
      {/snippet}
    </InlineEditableName>
  {/snippet}

  <PresetPickerActions onCreate={createPersona} onImport={importPersona} />
</PresetPickerLayout>
