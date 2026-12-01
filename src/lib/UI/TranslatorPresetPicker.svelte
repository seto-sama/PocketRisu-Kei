<script lang="ts">
    import { language } from 'src/lang'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import { removeTagFromItems, toggleItemTag } from 'src/ts/preset/tags'
    import { exportPreset, importPresets } from 'src/ts/preset/transfer'
    import { withPresetUndo } from 'src/ts/preset/undo'
    import { DBState } from 'src/ts/stores.svelte'
    import {
        appendTranslatorPreset,
        createTranslatorPreset,
        duplicateTranslatorPreset,
        moveTranslatorPreset,
        removeTranslatorPreset,
        syncCurrentTranslatorPresetToLegacyFields,
        type TranslatorPreset,
    } from 'src/ts/translator/presets'
    import InlineEditableName from './components/InlineEditableName.svelte'
    import PresetPickerActions from './PresetPickerActions.svelte'
    import PresetPickerLayout from './PresetPickerLayout.svelte'

    interface Props {
        open?: boolean
        // Without these the picker drives the global translator preset.
        selectedIndex?: number
        onSelect?: (index: number) => void
        // Duplicates and imports keep the picker open, so the owner re-points its selection here.
        onAdded?: (preset: TranslatorPreset) => void
        onDeleted?: (preset: TranslatorPreset) => void
        configure?: () => void
    }

    let {
        open = $bindable(false),
        selectedIndex,
        onSelect,
        onAdded,
        onDeleted,
        configure,
    }: Props = $props()

    let selectedFolder = $state('all')
    const presets = $derived(DBState.db.translatorPresets ?? [])

    function select(index: number) {
        if (!presets[index]) return
        if (onSelect) onSelect(index)
        else {
            DBState.db.translatorPresetId = index
            syncCurrentTranslatorPresetToLegacyFields(DBState.db)
        }
        open = false
    }

    function create() {
        const preset = createTranslatorPreset()
        preset.tagIds = undefined
        select(appendTranslatorPreset(DBState.db, preset))
    }

    function duplicate(index: number) {
        const preset = duplicateTranslatorPreset(DBState.db, index, language.copy)
        if (!preset) return
        notifySuccess(language.presetDuplicated)
        onAdded?.(preset)
    }

    async function importPreset() {
        const preset = await importPresets('translator')
        if (preset) onAdded?.(preset)
    }

    async function remove(index: number) {
        if (presets.length <= 1) {
            notifyError(language.errors.onlyOnePreset)
            return
        }
        const target = presets[index]
        if (!target || !await alertConfirm(`${language.removeConfirm}${target.name}`)) return
        const removed = withPresetUndo(['translatorPresets'], () => removeTranslatorPreset(DBState.db, index))
        if (removed) onDeleted?.(target)
    }
</script>

{#if open}
    <PresetPickerLayout
        title={`${language.translate} ${language.presets}`}
        folders={DBState.db.translatorPresetTags ?? []}
        itemFolderIds={presets.map(preset => preset.tagIds)}
        organizationKind="tag"
        organizationUndoKeys={['translatorPresets', 'translatorPresetTags']}
        itemNames={presets.map(preset => preset.name)}
        itemDragDataKey="translatorPresetIndex"
        bind:selectedFolder
        bind:open
        {configure}
        onFoldersChange={(tags) => { DBState.db.translatorPresetTags = tags }}
        onAssignItem={(index, tagId) => { DBState.db.translatorPresets = toggleItemTag(presets, index, tagId) }}
        onDeleteFolder={(tagId) => { DBState.db.translatorPresets = removeTagFromItems(presets, tagId) }}
        onMoveItem={(fromIndex, toIndex) => { moveTranslatorPreset(DBState.db, fromIndex, toIndex) }}
        onDuplicateItem={duplicate}
        onDeleteItem={remove}
        onExportItem={(index) => exportPreset('translator', index)}
        selectedItemIndex={selectedIndex ?? DBState.db.translatorPresetId}
        onSelectItem={select}
        itemRenameable
    >
        {#snippet itemContent(index, renameController)}
            <InlineEditableName
                controller={renameController}
                bind:value={DBState.db.translatorPresets[index].name}
                size="default"
                editorLeadingInset="row"
                placeholder="string"
                onActivate={() => select(index)}
            />
        {/snippet}
        <PresetPickerActions onCreate={create} onImport={importPreset} />
    </PresetPickerLayout>
{/if}
