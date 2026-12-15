<script lang="ts">
    import { SaveIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { DBState, overlayState } from 'src/ts/stores.svelte'
    import {
        applyToggleValues,
        getActiveBotPreset,
        snapshotCurrentToggleValues,
        type TogglePreset,
    } from 'src/ts/storage/database.svelte'
    import { alertConfirm, alertInput, notifySuccess } from 'src/ts/alert.svelte'
    import { exportPreset, importPresets } from 'src/ts/preset/transfer'
    import { duplicatePresetItem, movePresetItem } from 'src/ts/preset/collection'
    import PresetPickerLayout from './PresetPickerLayout.svelte'
    import PresetPickerActions from './PresetPickerActions.svelte'
    import InlineEditableName from './components/InlineEditableName.svelte'

    let selectedFolder = $state('current')
    const presets = $derived(DBState.db.togglePresets ?? [])
    const currentPromptPresetName = $derived(getActiveBotPreset()?.name)
    const folders = $derived([
        { id: 'current', name: language.togglePresetFilterCurrent },
        { id: 'other', name: language.togglePresetFilterOther },
    ])

    function close() {
        overlayState.togglePresetsOpen = false
    }

    function setPresets(next: TogglePreset[]) {
        DBState.db.togglePresets = next
    }

    async function applyPreset(index: number) {
        const preset = presets[index]
        if (!preset) return
        const msg =
            preset.promptPresetName === currentPromptPresetName
                ? language.togglePresetApplyConfirm
                : language.togglePresetMismatchConfirm
        if (!(await alertConfirm(msg))) return
        applyToggleValues(preset.values)
        notifySuccess(language.togglePresetApplied(preset.name))
        close()
    }

    function renamePreset(index: number, value: string) {
        const name = value.trim()
        const preset = presets[index]
        if (!name || !preset || name === preset.name) return
        const oldName = preset.name
        setPresets(presets.map((item, i) => (i === index ? { ...item, name } : item)))
        notifySuccess(language.togglePresetRenamed(oldName, name))
    }

    async function overwritePreset(index: number) {
        const preset = presets[index]
        if (!preset || !(await alertConfirm(language.togglePresetOverwriteConfirm(preset.name)))) return
        setPresets(
            presets.map((item, i) =>
                i === index
                    ? { ...item, values: snapshotCurrentToggleValues(), promptPresetName: currentPromptPresetName }
                    : item,
            ),
        )
        notifySuccess(language.togglePresetOverwritten(preset.name))
    }

    function duplicatePreset(index: number) {
        const result = duplicatePresetItem(
            presets,
            index,
            source => ({
                ...$state.snapshot(source),
                name: `${source.name} ${language.copy}`,
            }),
            index + 1,
        )
        if (!result.changed) return
        setPresets(result.items)
        notifySuccess(language.togglePresetDuplicated(result.item!.name))
    }

    async function deletePreset(index: number) {
        const preset = presets[index]
        if (!preset || !(await alertConfirm(language.togglePresetDeleteConfirm(preset.name)))) return
        setPresets(presets.toSpliced(index, 1))
        notifySuccess(language.togglePresetDeleted(preset.name))
    }

    async function saveNewPreset() {
        const name = await alertInput(language.togglePresetNamePrompt)
        if (!name) return
        setPresets([
            ...presets,
            { name, values: snapshotCurrentToggleValues(), promptPresetName: currentPromptPresetName },
        ])
        notifySuccess(language.togglePresetSaved(name))
    }
</script>

<PresetPickerLayout
    title={language.togglePresetList}
    {folders}
    itemFolderIds={presets.map(preset => (preset.promptPresetName === currentPromptPresetName ? 'current' : 'other'))}
    itemNames={presets.map(preset => preset.name)}
    itemSearchTexts={presets.map(preset => `${preset.name} ${preset.promptPresetName ?? ''}`)}
    itemDragDataKey="togglePresetIndex"
    bind:selectedFolder
    onRequestClose={close}
    onFoldersChange={() => {}}
    onAssignItem={() => {}}
    onDeleteFolder={() => {}}
    folderReadOnly
    showCreateFolder={false}
    showUncategorized={false}
    folderEmptyMessage={language.togglePresetEmpty}
    onMoveItem={(from, to) => setPresets(movePresetItem(presets, 0, from, to).items)}
    onSelectItem={index => {
        void applyPreset(index)
    }}
    itemActions={index => [
        {
            label: language.togglePresetOverwrite,
            icon: SaveIcon,
            onSelect: () => {
                void overwritePreset(index)
            },
        },
    ]}
    onDuplicateItem={duplicatePreset}
    onExportItem={index => exportPreset('toggle', index)}
    onDeleteItem={index => {
        void deletePreset(index)
    }}
    itemRenameable
>
    {#snippet itemContent(index, renameController)}
        <InlineEditableName
            controller={renameController}
            value={presets[index].name}
            editorLeadingInset="row"
            onActivate={() => {
                void applyPreset(index)
            }}
            onCommit={value => renamePreset(index, value)}
        >
            {#snippet display()}
                <span class="min-w-0 truncate">
                    <span>{presets[index].name}</span>{' '}<span class="text-subtext">
                        / {presets[index].promptPresetName ?? language.togglePresetNoPromptPreset}
                    </span>
                </span>
            {/snippet}
        </InlineEditableName>
    {/snippet}
    <PresetPickerActions onCreate={saveNewPreset} onImport={() => importPresets('toggle')} />
</PresetPickerLayout>
