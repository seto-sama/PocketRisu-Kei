<script lang="ts">
  import { alertConfirm, notifyError } from '../../ts/alert.svelte'
  import { language } from '../../lang'
  import { changeToThemePreset, themePresetTemplate } from '../../ts/storage/database.svelte'
  import { saveThemePreset } from '../../ts/storage/themePresets'
  import { exportPreset, importPresets } from '../../ts/preset/transfer'
  import { DBState } from 'src/ts/stores.svelte'
  import InlineEditableName from '../UI/components/InlineEditableName.svelte'
  import PresetPickerLayout from '../UI/PresetPickerLayout.svelte'
  import PresetPickerActions from '../UI/PresetPickerActions.svelte'
  import { updateColorScheme, updateTextThemeAndCSS } from 'src/ts/gui/colorscheme'
  import { updateAnimationDurationMultiplier } from 'src/ts/gui/animation'
  import { updateGuisize } from 'src/ts/gui/guisize'
  import { appendPresetItem, clonePresetWithNewId, movePresetItem, removePresetItem } from 'src/ts/preset/collection'
  import { commitIndexedPresets, duplicateIndexedPreset } from 'src/ts/preset/indexedPresets'
  import { withPresetUndo } from 'src/ts/preset/undo'
  let selectedFolder = $state('all')
  let { open = $bindable(true) }: { open?: boolean } = $props()

  function close() {
    open = false
  }

  function movePreset(fromIndex: number, toIndex: number) {
    const { themePresets, themePresetsId } = DBState.db
    commitIndexedPresets(DBState.db, 'themePresets', movePresetItem(themePresets, themePresetsId, fromIndex, toIndex))
  }

  function activatePreset(index: number, saveCurrent = true) {
    changeToThemePreset(index, saveCurrent)
    updateColorScheme()
    updateTextThemeAndCSS()
    updateAnimationDurationMultiplier()
    updateGuisize()
  }

  function selectPreset(index: number) {
    activatePreset(index)
    close()
  }

  async function deletePreset(index: number) {
    const preset = DBState.db.themePresets[index]
    if (!preset) return
    if (DBState.db.themePresets.length === 1) {
      notifyError(language.errors.onlyOnePreset)
      return
    }
    if (!(await alertConfirm(language.deleteConfirm(preset.name)))) return
    saveThemePreset(DBState.db)
    const result = removePresetItem(DBState.db.themePresets, DBState.db.themePresetsId, preset.id)
    if (!result.changed) return
    withPresetUndo(['themePresets'], () => {
      DBState.db.themePresets = result.items
      activatePreset(result.selectedIndex, false)
    })
  }

  function duplicatePreset(index: number) {
    saveThemePreset(DBState.db)
    if (duplicateIndexedPreset(DBState.db, 'themePresets', index, language.copy)) {
      activatePreset(DBState.db.themePresetsId, false)
    }
  }
</script>

<PresetPickerLayout
  title={language.themePresets}
  titleHelpKey="themePresets"
  collection="themePresets"
  bind:selectedFolder
  itemDragDataKey="presetIndex"
  bind:open
  selectedItemIndex={DBState.db.themePresetsId}
  onMoveItem={movePreset}
  onSelectItem={selectPreset}
  onDuplicateItem={duplicatePreset}
  onExportItem={index => exportPreset('theme', index)}
  onDeleteItem={deletePreset}
  itemRenameable
>
  {#snippet itemContent(index, renameController)}
    <InlineEditableName
      controller={renameController}
      bind:value={DBState.db.themePresets[index].name}
      size="default"
      editorLeadingInset="row"
      placeholder="string"
      onActivate={() => selectPreset(index)}
    />
  {/snippet}

  <PresetPickerActions
    onCreate={() => {
      const newPreset = clonePresetWithNewId(themePresetTemplate)
      newPreset.name = 'New Theme'
      newPreset.tagIds = undefined
      const result = appendPresetItem(DBState.db.themePresets, newPreset)
      DBState.db.themePresets = result.items
      selectPreset(result.selectedIndex)
    }}
    onImport={async () => {
      if (await importPresets('theme')) activatePreset(DBState.db.themePresets.length - 1)
    }}
  />
</PresetPickerLayout>
