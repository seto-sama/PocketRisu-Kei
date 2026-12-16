<script lang="ts">
    import { SquarePenIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import {
        captureNAIImageCoreSettings,
        type ImageGenerationPreset,
        type NAIImageCoreSettings,
    } from 'src/ts/imageGeneration/presets'
    import { openSettings, SettingsRoute } from 'src/ts/routing'
    import { DBState, settingsMenu } from 'src/ts/stores.svelte'
    import Button from './components/Button.svelte'
    import Dialog from './components/Dialog.svelte'
    import Input from './components/Input.svelte'
    import NovelAIImageCoreSettings from './NovelAIImageCoreSettings.svelte'
    import ImageGenerationPresetPicker from './ImageGenerationPresetPicker.svelte'
    import PresetBindingTrigger from './PresetBindingTrigger.svelte'

    interface Props {
        compact?: boolean
        open?: boolean
        showConfigure?: boolean
        onConfigure?: () => void
    }

    let { compact = false, open = $bindable(false), showConfigure = false, onConfigure = () => {} }: Props = $props()

    let editorOpen = $state(false)
    let editingPresetId = $state('')
    let editorName = $state('')
    let editorSettings = $state<NAIImageCoreSettings>()
    const presets = $derived(DBState.db.imageGenerationPresets ?? [])
    const selectedItemIndex = $derived(DBState.db.imageGenerationPresetId)
    const selectedPreset = $derived(presets[selectedItemIndex])

    function configure() {
        open = false
        onConfigure()
        settingsMenu.otherBots = 2
        openSettings(SettingsRoute.OtherBots)
    }

    function startEdit(index: number) {
        const preset = presets[index]
        if (!preset) return
        editingPresetId = preset.id
        editorName = preset.name
        editorSettings = captureNAIImageCoreSettings(preset.settings)
        editorOpen = true
    }

    function saveEditor() {
        const draft = editorSettings
        const name = editorName.trim()
        const index = presets.findIndex(preset => preset.id === editingPresetId)
        const preset = presets[index]
        if (!draft || !preset || !name) return
        const sourceConfig = draft.NAIImgConfig
        const nextPresets = [...presets]
        nextPresets[index] = {
            ...preset,
            name,
            settings: {
                ...preset.settings,
                NAIImgModel: draft.NAIImgModel,
                NAIImgSizePreset: draft.NAIImgSizePreset,
                NAIImgOrientation: draft.NAIImgOrientation,
                NAIImgConfig: {
                    ...preset.settings.NAIImgConfig,
                    width: sourceConfig.width,
                    height: sourceConfig.height,
                    sampler: sourceConfig.sampler,
                    noise_schedule: sourceConfig.noise_schedule,
                    steps: sourceConfig.steps,
                    scale: sourceConfig.scale,
                    cfg_rescale: sourceConfig.cfg_rescale,
                },
            },
        }
        DBState.db.imageGenerationPresets = nextPresets
        editorOpen = false
    }

    $effect(() => {
        if (editorOpen) return
        editorSettings = undefined
        editingPresetId = ''
        editorName = ''
    })

    function closeEditorFor(removed: ImageGenerationPreset) {
        if (editingPresetId === removed.id) editorOpen = false
    }
</script>

<ImageGenerationPresetPicker
    bind:open
    configure={showConfigure ? configure : undefined}
    onDeleted={closeEditorFor}
    itemActions={index => [{ label: language.edit, icon: SquarePenIcon, onSelect: () => startEdit(index) }]}
/>

<PresetBindingTrigger
    {compact}
    label={language.imageGenerationPreset}
    activeName={selectedPreset?.name ?? language.modelPresetDeleted}
    onOpen={() => {
        open = true
    }}
    onEdit={selectedPreset ? () => startEdit(selectedItemIndex) : undefined}
    state={selectedPreset ? 'selected' : 'warning'}
/>

<Dialog bind:open={editorOpen} size="default" closable>
    {#snippet title()}{language.imageGenerationPreset} {language.edit}{/snippet}
    {#if editorSettings}
        <label class="flex items-center justify-between gap-3 pb-3 text-sm text-maintext">
            <span>{language.imageGenerationPresetName}</span>
            <Input bind:value={editorName} commitMode="input" className="w-(--risu-control-width) text-sm" size="sm" />
        </label>
        <div class="[&>*:first-child]:border-t-0 border-t border-darkborderc">
            <NovelAIImageCoreSettings settings={editorSettings} />
        </div>
    {/if}
    {#snippet footer()}
        <Button
            variant="outline"
            onclick={() => {
                editorOpen = false
            }}
        >
            {language.cancel}
        </Button>
        <Button variant="primary" disabled={!editorName.trim()} onclick={saveEditor}>{language.confirm}</Button>
    {/snippet}
</Dialog>
