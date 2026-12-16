<script lang="ts">
    import { language } from 'src/lang'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import NovelAIReferenceList from 'src/lib/Setting/Pages/NovelAIReferenceList.svelte'
    import ImageReferencePresetList from 'src/lib/UI/ImageReferencePresetList.svelte'
    import PresetHeader from '../../UI/components/PresetHeader.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import { getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
    import { supportsNAIReferenceMode } from 'src/ts/imageGeneration/novelaiReference'
    import { DBState } from 'src/ts/stores.svelte'

    let pickerOpen = $state(false)
    let selectedId = $state('')
    const presets = $derived(DBState.db.imageReferencePresets ?? [])
    const preset = $derived(presets.find(item => item.id === selectedId) ?? presets[0])
    const model = $derived(getCurrentImageGenerationPreset(DBState.db).settings.NAIImgModel)
</script>

<div class="flex flex-col w-full">
    <SettingLayout variant="section" first>
        <div class="[&>*:first-child]:border-t-0">
            <SettingLayout
                variant="row"
                title={language.imageReferencePreset}
                description={language.help.imageReferencePreset}
            >
                {#snippet control()}
                    <PresetHeader
                        compact
                        label={language.imageReferencePreset}
                        activeName={preset?.name ?? language.none}
                        onManage={() => (pickerOpen = true)}
                    />
                {/snippet}
            </SettingLayout>
            {#if preset}
                <SettingLayout
                    variant="row"
                    title={language.imageSettings.referenceKind}
                    description={language.help.naiImageReference}
                >
                    {#snippet control()}
                        <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={preset.mode}>
                            <SelectOption value="reference">{language.imageSettings.characterReference}</SelectOption>
                            <SelectOption value="vibe">{language.imageSettings.vibeTransfer}</SelectOption>
                        </Select>
                    {/snippet}
                </SettingLayout>
                {#if !supportsNAIReferenceMode(preset.mode, model)}
                    <p class="pb-3 text-xs text-danger">{language.imageSettings.referenceUnsupportedModel}</p>
                {/if}
                <div class="pb-3">
                    {#key `${preset.id}:${preset.mode}`}
                        <NovelAIReferenceList
                            kind={preset.mode === 'vibe' ? 'vibe' : 'precise'}
                            generationModel={model}
                            bind:preciseReferences={preset.preciseReferences}
                            bind:vibeReferences={preset.vibeReferences}
                        />
                    {/key}
                </div>
            {/if}
        </div>
    </SettingLayout>
</div>

<ImageReferencePresetList
    mode="manage"
    bind:open={pickerOpen}
    selectedId={preset?.id}
    onSelect={id => (selectedId = id)}
/>
