<script lang="ts">
    import { contextAction } from 'src/ts/gui/longtouch'
    import { language } from 'src/lang'
    import { alertConfirm, notifySuccess } from 'src/ts/alert.svelte'
    import { requestImmediateSave } from 'src/ts/globalApi.svelte'
    import { getCharImage } from 'src/ts/characters'
    import { getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
    import {
        MAX_NAI_REFERENCES,
        countNAIReferencePresetEntries,
        getConfiguredNAIPreciseReferences,
        getConfiguredNAIVibeReferences,
        getEnabledNAIReferencePresetIds,
        resolveNAIReferencePresets,
        supportsNAIReferenceMode,
        usesNAICharacterImage,
        type NAIReferenceMode,
        type NAIReferencePreset,
    } from 'src/ts/imageGeneration/novelaiReference'
    import {
        appendNAIReferencePreset,
        createNAIReferencePreset,
        duplicateNAIReferencePreset,
        moveNAIReferencePreset,
        removeNAIReferencePreset,
    } from 'src/ts/imageGeneration/referencePresets'
    import { removeTagFromItems, toggleItemTag } from 'src/ts/preset/tags'
    import { withPresetUndo } from 'src/ts/preset/undo'
    import { openSettings, SettingsRoute } from 'src/ts/routing'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
    import { getCurrentCharacter, type character as Character } from 'src/ts/storage/database.svelte'
    import { DBState, settingsMenu } from 'src/ts/stores.svelte'
    import ActionBar from './components/ActionBar.svelte'
    import InlineEditableName from './components/InlineEditableName.svelte'
    import Switch from './components/Switch.svelte'
    import PresetPickerActions from './PresetPickerActions.svelte'
    import { exportPreset, importPresets } from 'src/ts/preset/transfer'
    import PresetPickerLayout from './PresetPickerLayout.svelte'

    interface Props {
        open?: boolean
        mode: 'toggle' | 'manage'
        character?: Character
        selectedId?: string
        onSelect?: (id: string) => void
        onConfigure?: () => void
    }

    let { open = $bindable(false), mode, character, selectedId, onSelect, onConfigure }: Props = $props()

    let selectedFolder = $state('all')

    const presets = $derived(DBState.db.imageReferencePresets ?? [])
    const tags = $derived(DBState.db.imageReferencePresetTags ?? [])
    const chat = $derived(character?.chats?.[getChatPage(character)])
    const model = $derived(getCurrentImageGenerationPreset(DBState.db).settings.NAIImgModel)
    const globalIds = $derived(DBState.db.imageReferencePresetIds ?? [])
    const chatIds = $derived(chat?.imageReferencePresetIds ?? [])
    const resolved = $derived(
        resolveNAIReferencePresets(presets, getEnabledNAIReferencePresetIds(globalIds, chatIds), model),
    )

    function modeLabel(referenceMode: NAIReferenceMode) {
        return referenceMode === 'vibe'
            ? language.imageSettings.vibeTransfer
            : language.imageSettings.characterReference
    }

    function iconSource(preset: NAIReferencePreset): string | undefined {
        if (DBState.db.hideAllImages) return undefined
        if (preset.mode === 'vibe')
            return getConfiguredNAIVibeReferences(preset.vibeReferences, model)[0]?.data?.thumbnail || undefined
        const first = getConfiguredNAIPreciseReferences(preset.preciseReferences)[0]
        if (!first) return undefined
        return (usesNAICharacterImage(first) ? (character ?? getCurrentCharacter())?.image : first.image) || undefined
    }

    function resolveIcon(source: string): string | Promise<string> {
        return source.startsWith('data:') ? source : getCharImage(source, 'plain').catch(() => '')
    }

    function isEnabled(id: string) {
        return globalIds.includes(id) || chatIds.includes(id)
    }

    function blockedReason(preset: NAIReferencePreset): string | undefined {
        if (!supportsNAIReferenceMode(preset.mode, model)) return language.imageSettings.referenceUnsupportedModel
        if (resolved.appliedIds.includes(preset.id)) return undefined
        if (resolved.mode && resolved.mode !== preset.mode) return language.imageSettings.referenceModeConflict
        if (resolved.count + countNAIReferencePresetEntries(preset, model) > MAX_NAI_REFERENCES) {
            return language.imageSettings.referenceLimitExceeded(MAX_NAI_REFERENCES)
        }
        return undefined
    }

    function setChatEnabled(preset: NAIReferencePreset, checked: boolean) {
        if (!chat) return
        if (checked) {
            if (blockedReason(preset)) return
            chat.imageReferencePresetIds = [...chatIds.filter(id => id !== preset.id), preset.id]
        } else {
            // One switch shows both scopes, so turning it off clears the global choice too.
            chat.imageReferencePresetIds = chatIds.filter(id => id !== preset.id)
            DBState.db.imageReferencePresetIds = globalIds.filter(id => id !== preset.id)
        }
        // The server reads enabled presets from the saved data when generating.
        void requestImmediateSave()
    }

    function toggleGlobal(preset: NAIReferencePreset, event: MouseEvent) {
        event.preventDefault()
        event.stopPropagation()
        if (isEnabled(preset.id)) setChatEnabled(preset, false)
        else if (!blockedReason(preset)) {
            DBState.db.imageReferencePresetIds = [...globalIds, preset.id]
            void requestImmediateSave()
        }
    }

    function selectItem(index: number) {
        const preset = presets[index]
        if (!preset) return
        if (mode === 'toggle') {
            setChatEnabled(preset, !isEnabled(preset.id))
            return
        }
        onSelect?.(preset.id)
        open = false
    }

    function configure() {
        open = false
        onConfigure?.()
        settingsMenu.otherBots = 3
        openSettings(SettingsRoute.OtherBots)
    }

    function assignTag(index: number, tagId: string | undefined) {
        DBState.db.imageReferencePresets = toggleItemTag(presets, index, tagId)
    }

    function deleteTag(tagId: string) {
        DBState.db.imageReferencePresets = removeTagFromItems(presets, tagId)
    }

    function addPreset() {
        const preset = createNAIReferencePreset(language.imageReferencePresetNew)
        appendNAIReferencePreset(DBState.db, preset)
        onSelect?.(preset.id)
        open = false
    }

    async function deletePreset(index: number) {
        const target = presets[index]
        if (!target || !(await alertConfirm(language.deleteConfirm(target.name)))) return
        withPresetUndo(['imageReferencePresets', 'imageReferencePresetIds'], () =>
            removeNAIReferencePreset(DBState.db, index),
        )
    }

    function duplicatePreset(index: number) {
        if (duplicateNAIReferencePreset(DBState.db, index, language.copy)) notifySuccess(language.presetDuplicated)
    }
</script>

{#if open}
    <PresetPickerLayout
        title={mode === 'toggle' ? language.imageReferenceSettings : language.imageReferencePreset}
        titleHelpKey={mode === 'toggle' ? 'imageReferencePresetToggle' : undefined}
        folders={tags}
        itemFolderIds={presets.map(preset => preset.tagIds)}
        organizationKind="tag"
        organizationUndoKeys={['imageReferencePresets', 'imageReferencePresetTags']}
        itemNames={presets.map(preset => preset.name)}
        itemDragDataKey="imageReferencePresetIndex"
        bind:selectedFolder
        bind:open
        configure={mode === 'toggle' ? configure : undefined}
        onFoldersChange={next => {
            DBState.db.imageReferencePresetTags = next
        }}
        onAssignItem={assignTag}
        onDeleteFolder={deleteTag}
        onMoveItem={(fromIndex, toIndex) => moveNAIReferencePreset(DBState.db, fromIndex, toIndex)}
        onSelectItem={selectItem}
        onDuplicateItem={mode === 'manage' ? duplicatePreset : undefined}
        onDeleteItem={mode === 'manage' ? deletePreset : undefined}
        onExportItem={mode === 'manage' ? index => exportPreset('imageReference', index) : undefined}
        selectedItemIndex={mode === 'manage' ? presets.findIndex(preset => preset.id === selectedId) : undefined}
        itemRenameable={mode === 'manage'}
    >
        {#snippet itemContent(index, renameController)}
            {@const preset = presets[index]}
            {@const reason = mode === 'toggle' ? blockedReason(preset) : undefined}
            {@const icon = iconSource(preset)}
            {#if icon}
                {#await resolveIcon(icon)}
                    <span class="mr-2 size-6 min-w-6 shrink-0 rounded-md bg-selected"></span>
                {:then src}
                    <img
                        src={src || undefined}
                        alt="icon"
                        class="mr-2 size-6 min-w-6 shrink-0 rounded-md bg-selected object-cover"
                        decoding="async"
                    />
                {/await}
            {/if}
            <InlineEditableName
                controller={renameController}
                bind:value={DBState.db.imageReferencePresets[index].name}
                size="default"
                editorLeadingInset={icon ? 'border' : 'row'}
                placeholder={language.imageReferencePresetNew}
                disabled={mode === 'toggle'}
                onActivate={() => selectItem(index)}
            >
                {#snippet display()}
                    <span class="min-w-0 truncate">
                        <span>{preset.name}</span>{' '}<span class={reason ? 'text-danger' : 'text-subtext'}>
                            / {reason ??
                                language.imageSettings.referencePresetSummary(
                                    modeLabel(preset.mode),
                                    countNAIReferencePresetEntries(preset, model),
                                )}
                        </span>
                    </span>
                {/snippet}
            </InlineEditableName>
            {#if mode === 'toggle'}
                {@const enabled = isEnabled(preset.id)}
                <div
                    class="mr-1 flex shrink-0 items-center"
                    role="presentation"
                    onclick={event => event.stopPropagation()}
                    {@attach contextAction(event => toggleGlobal(preset, event))}
                >
                    <Switch
                        checked={enabled}
                        disabled={!enabled && !!reason}
                        ariaLabel={preset.name}
                        className={globalIds.includes(preset.id) ? 'data-[state=checked]:bg-scoped' : ''}
                        onCheckedChange={checked => setChatEnabled(preset, checked)}
                    />
                </div>
            {/if}
        {/snippet}
        {#if mode === 'toggle'}
            <ActionBar mode="inline" className="shrink-0">
                <span class="flex h-6 w-full items-center justify-end px-1 text-sm text-subtext">
                    {language.imageSettings.referenceCount(resolved.count, MAX_NAI_REFERENCES)}
                </span>
            </ActionBar>
        {:else}
            <PresetPickerActions onCreate={addPreset} onImport={() => importPresets('imageReference')} />
        {/if}
    </PresetPickerLayout>
{/if}
