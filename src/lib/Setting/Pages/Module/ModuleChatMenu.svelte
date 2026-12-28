<script lang="ts">
  import { setModuleScope } from 'src/ts/process/moduleSelection'
  import { contextAction } from 'src/ts/gui/longtouch'
  import { WaypointsIcon } from '@lucide/svelte'
  import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
  import { language } from 'src/lang'
  import PresetPickerLayout from 'src/lib/UI/PresetPickerLayout.svelte'
  import PresetPickerActions from 'src/lib/UI/PresetPickerActions.svelte'
  import InlineEditableName from '../../../UI/components/InlineEditableName.svelte'
  import Switch from '../../../UI/components/Switch.svelte'
  import { requestImmediateSave } from 'src/ts/storage/databaseSave.svelte'
  import { AddonSettingsTab, openAddonSettings } from 'src/ts/routing'
  import { DBState, invalidateDisplay, selIdState } from 'src/ts/stores.svelte'
  import { movePresetItem } from 'src/ts/preset/collection'

  interface Props {
    open?: boolean
    folderManagement?: boolean
    onCreateModule?: () => void
    onImportModule?: () => void
    onDuplicateModule?: (index: number) => void
    onExportModule?: (index: number) => void
    onDeleteModule?: (index: number) => void
  }
  let {
    open = $bindable(true),
    folderManagement = false,
    onCreateModule,
    onImportModule,
    onDuplicateModule,
    onExportModule,
    onDeleteModule,
  }: Props = $props()
  let moduleSearch = $state('')
  let selectedFolder = $state('all')

  function currentCharacter() {
    return DBState.db.characters[selIdState.selId]
  }

  function currentChat() {
    const character = currentCharacter()
    return character?.chats?.[getChatPage(character)]
  }

  function isGlobal(moduleId: string) {
    return DBState.db.enabledModules.includes(moduleId)
  }

  function isPrimary(moduleId: string) {
    return currentChat()?.modules?.includes(moduleId) ?? false
  }

  function isScoped(moduleId: string) {
    return currentCharacter()?.modules?.includes(moduleId) ?? false
  }

  function setPrimary(moduleId: string, checked: boolean) {
    if (isGlobal(moduleId)) return
    const chat = currentChat()
    const character = currentCharacter()
    if (!chat || !character) return
    setModuleScope(character, chat, moduleId, checked ? 'chat' : 'off')
    invalidateDisplay()
  }

  function toggleScoped(moduleId: string, event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (isGlobal(moduleId)) return
    const character = currentCharacter()
    const chat = currentChat()
    if (!character || !chat) return
    setModuleScope(character, chat, moduleId, isScoped(moduleId) || isPrimary(moduleId) ? 'off' : 'card')
    invalidateDisplay()
  }

  function moveModule(fromIndex: number, toIndex: number) {
    const result = movePresetItem(DBState.db.modules, -1, fromIndex, toIndex)
    if (!result.changed) return
    DBState.db.modules = result.items
    void requestImmediateSave()
  }

  function openModuleSettings() {
    openAddonSettings(AddonSettingsTab.Module)
    open = false
  }
</script>

<PresetPickerLayout
  title={language.module.plural}
  titleHelpKey={folderManagement ? undefined : 'chatModulesInfo'}
  collection="modules"
  itemSearchTexts={DBState.db.modules.map(rmodule => `${rmodule.name}\n${rmodule.description ?? ''}`)}
  searchPlaceholder={language.search}
  itemDragDataKey="moduleIndex"
  bind:selectedFolder
  bind:searchQuery={moduleSearch}
  onMoveItem={moveModule}
  onDuplicateItem={folderManagement ? onDuplicateModule : undefined}
  onExportItem={folderManagement ? onExportModule : undefined}
  onDeleteItem={folderManagement ? onDeleteModule : undefined}
  itemDeleteLabel={language.moduleDeleteAction}
  showDuplicateItem={index => !DBState.db.modules[index]?.mcp}
  showExportItem={index => !DBState.db.modules[index]?.mcp}
  bind:open
  configure={folderManagement ? undefined : openModuleSettings}
  itemRenameable={folderManagement}
>
  {#snippet itemContent(index, renameController)}
    {const rmodule = $derived(DBState.db.modules[index])}
    {#if rmodule.mcp}
      <WaypointsIcon size={18} class="mr-2 shrink-0 text-subtext" />
    {/if}
    <InlineEditableName
      controller={renameController}
      bind:value={DBState.db.modules[index].name}
      size="default"
      editorLeadingInset={rmodule.mcp ? 'border' : 'row'}
      placeholder="string"
      disabled={!folderManagement}
    >
      {#snippet display()}
        <span class="min-w-0 truncate">
          <span class={{ isModuleGlobal: isGlobal(rmodule.id) }}>{rmodule.name}</span>
          {#if rmodule.description}
            <span class="text-subtext"> / {rmodule.description}</span>
          {/if}
        </span>
      {/snippet}
    </InlineEditableName>

    {#if !folderManagement}
      <div
        class="mr-1 flex shrink-0 items-center"
        role="presentation"
        onclick={event => event.stopPropagation()}
        {@attach contextAction(event => toggleScoped(rmodule.id, event))}
      >
        <Switch
          checked={isPrimary(rmodule.id) || isScoped(rmodule.id)}
          disabled={isGlobal(rmodule.id)}
          className={isScoped(rmodule.id) && !isPrimary(rmodule.id) ? 'data-[state=checked]:bg-scoped' : ''}
          onCheckedChange={checked => setPrimary(rmodule.id, checked)}
        />
      </div>
    {/if}
  {/snippet}

  {#if folderManagement}
    <PresetPickerActions onCreate={onCreateModule} onImport={onImportModule} />
  {/if}
</PresetPickerLayout>

<style>
  .isModuleGlobal {
    color: var(--risu-theme-subtext);
  }
</style>
