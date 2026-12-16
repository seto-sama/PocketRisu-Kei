<script lang="ts">
    import { language } from 'src/lang'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import ApiKeyModeControl, {
        getInitialApiKeyInputMode,
        type ApiKeyInputMode,
    } from 'src/lib/Setting/ApiKeyModeControl.svelte'
    import Switch from '../../UI/components/Switch.svelte'
    import Button from '../../UI/components/Button.svelte'
    import NumberInput from '../../UI/components/NumberInput.svelte'
    import Input from '../../UI/components/Input.svelte'
    import Textarea from '../../UI/components/Textarea.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import { DBState } from 'src/ts/stores.svelte'
    import { listApiKeys } from 'src/ts/preset/apiKeyPool'
    import { selectSingleFile } from 'src/ts/util'
    import { notifyError } from 'src/ts/alert.svelte'
    import PresetHeader from '../../UI/components/PresetHeader.svelte'
    import { untrack } from 'svelte'
    import NovelAIImageCoreSettings from 'src/lib/UI/NovelAIImageCoreSettings.svelte'
    import ImageStylePresetList from 'src/lib/UI/ImageStylePresetList.svelte'
    import ImageGenerationPresetPicker from 'src/lib/UI/ImageGenerationPresetPicker.svelte'
    import { getNAIImageBaseModel } from 'src/ts/imageGeneration/novelaiEffort'

    const imagePreset = $derived(DBState.db.imageGenerationPresets[DBState.db.imageGenerationPresetId])
    const settings = $derived(imagePreset.settings)
    const imageNovelAIKeys = $derived.by(() => {
        void DBState.db.apiKeyPool
        return listApiKeys('novelai')
    })
    const imageNovelAIKeyRef = $derived(validImageKeyRef(imageNovelAIKeys))
    let imageNovelAIKeyMode = $state<ApiKeyInputMode>('direct')
    let presetPickerOpen = $state(false)

    function validImageKeyRef(keys: { id: string }[]): string {
        const ref = settings.imageApiKeyRefs?.novelai ?? ''
        return keys.some(key => key.id === ref) ? ref : ''
    }

    function selectImageKey(value: string) {
        settings.imageApiKeyRefs = {
            ...(settings.imageApiKeyRefs ?? {}),
            novelai: value || undefined,
        }
    }

    $effect(() => {
        if (settings.imageApiKeyRefs?.novelai && !imageNovelAIKeyRef) {
            selectImageKey('')
            imageNovelAIKeyMode = 'direct'
        }
    })

    // Re-init only on preset switch; tracking the key ref would undo the mode toggle.
    $effect(() => {
        void imagePreset.id
        untrack(() => {
            imageNovelAIKeyMode = getInitialApiKeyInputMode(imageNovelAIKeyRef, settings.NAIApiKey)
        })
    })

    async function importComfyWorkflow() {
        const config = settings.comfyConfig
        try {
            const file = await selectSingleFile(['json'])
            if (!file) return
            const workflow = new TextDecoder().decode(file.data)
            JSON.parse(workflow)
            config.workflow = workflow
        } catch (error) {
            notifyError(error instanceof SyntaxError ? language.imageSettings.invalidWorkflowJson : error)
        }
    }
</script>

<div class="flex flex-col w-full">
    <SettingLayout variant="section" first>
        <div class="[&>*:first-child]:border-t-0">
            <SettingLayout variant="row" title={language.imageGenerationPreset}>
                {#snippet control()}
                    <PresetHeader
                        compact
                        label={language.imageGenerationPreset}
                        activeName={imagePreset.name}
                        onManage={() => (presetPickerOpen = true)}
                    />
                {/snippet}
            </SettingLayout>
            <SettingLayout variant="row" title={language.imageStylePreset}>
                {#snippet control()}
                    <ImageStylePresetList compact />
                {/snippet}
            </SettingLayout>
            <SettingLayout
                variant="row"
                title={`${language.imageGeneration} ${language.provider}`}
                description={language.help.sdProvider}
            >
                {#snippet control()}
                    <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.sdProvider}>
                        <SelectOption value="">{language.none}</SelectOption>
                        <SelectOption value="novelai">Novel AI</SelectOption>
                        <SelectOption value="comfyui">ComfyUI</SelectOption>
                    </Select>
                {/snippet}
            </SettingLayout>
            <SettingLayout
                variant="row"
                title={language.imageSettings.animaArtistTagCompatibility}
                description={language.help.animaArtistTagCompatibility}
            >
                {#snippet control()}<Switch bind:checked={settings.animaArtistTagCompatibility} />{/snippet}
            </SettingLayout>

            {#if settings.sdProvider === 'novelai'}
                <SettingLayout variant="row" title={language.novelAIApiKey} description={language.help.novelaiToken}>
                    {#snippet control()}<ApiKeyModeControl
                            bind:mode={imageNovelAIKeyMode}
                            entries={imageNovelAIKeys}
                            selectedId={imageNovelAIKeyRef}
                            bind:directValue={settings.NAIApiKey}
                            onSelect={selectImageKey}
                            placeholder="pst-..."
                        />{/snippet}
                </SettingLayout>

                <SettingLayout variant="row" title={language.model} description={language.help.naiModel}>
                    {#snippet control()}<Select
                            className="w-(--risu-control-width) text-sm"
                            size="sm"
                            value={getNAIImageBaseModel(settings.NAIImgModel)}
                            onchange={event => (settings.NAIImgModel = event.currentTarget.value)}
                        >
                            <SelectOption value="nai-diffusion-5-full">NAI V5 Full</SelectOption>
                            <SelectOption value="nai-diffusion-5-curated">NAI V5 Curated</SelectOption>
                            <SelectOption value="nai-diffusion-4-5-full">NAI V4.5 Full</SelectOption>
                            <SelectOption value="nai-diffusion-4-5-curated">NAI V4.5 Curated</SelectOption>
                            <SelectOption value="nai-diffusion-4-full">NAI V4 Full</SelectOption>
                            <SelectOption value="nai-diffusion-4-curated-preview">NAI V4 Curated</SelectOption>
                        </Select>{/snippet}
                </SettingLayout>
                <NovelAIImageCoreSettings {settings} />
                {#if settings.NAIImgModel === 'nai-diffusion-4-5-full' || settings.NAIImgModel === 'nai-diffusion-4-5-curated' || settings.NAIImgModel === 'nai-diffusion-4-full' || settings.NAIImgModel === 'nai-diffusion-4-curated-preview'}
                    <SettingLayout
                        variant="row"
                        title={language.imageSettings.varietyPlus}
                        description={language.help.naiVarietyPlus}
                    >
                        {#snippet control()}<Switch bind:checked={settings.NAIImgConfig.variety_plus} />{/snippet}
                    </SettingLayout>
                {/if}

                {#if settings.NAIImgModel === 'nai-diffusion-4-full' || settings.NAIImgModel === 'nai-diffusion-4-curated-preview'}
                    <SettingLayout
                        variant="row"
                        title={language.imageSettings.useLegacyUc}
                        description={language.help.naiLegacyUC}
                    >
                        {#snippet control()}<Switch bind:checked={settings.NAIImgConfig.legacy_uc} />{/snippet}
                    </SettingLayout>
                {/if}
            {/if}

            {#if settings.sdProvider === 'comfyui'}
                <SettingLayout
                    variant="row"
                    title={`ComfyUI ${language.providerURL}`}
                    description={language.help.comfyUrl}
                >
                    {#snippet control()}<Input
                            commitMode="blur"
                            className="w-(--risu-control-width) text-sm"
                            size="sm"
                            placeholder="http://127.0.0.1:8188"
                            bind:value={settings.comfyUiUrl}
                        />{/snippet}
                </SettingLayout>
                <SettingLayout
                    variant="row"
                    title={language.imageSettings.comfyTimeout}
                    description={language.help.comfyTimeout}
                >
                    {#snippet control()}<NumberInput
                            className="w-(--risu-control-width) text-sm"
                            size="sm"
                            bind:value={settings.comfyConfig.timeout}
                            min={1}
                            max={120}
                        />{/snippet}
                </SettingLayout>
                <SettingLayout
                    variant="row"
                    title={language.imageSettings.workflow}
                    description={language.help.comfyWorkflow}
                    stacked
                >
                    <Textarea
                        commitMode="blur"
                        size="sm"
                        fullwidth
                        height="32"
                        bind:value={settings.comfyConfig.workflow}
                    />
                </SettingLayout>
                <SettingLayout variant="row" title={language.imageSettings.importWorkflow}>
                    {#snippet control()}
                        <Button variant="outline" size="sm" onclick={importComfyWorkflow} data-file-picker>
                            {language.select}
                        </Button>
                    {/snippet}
                </SettingLayout>
            {/if}
        </div>
    </SettingLayout>
</div>

<ImageGenerationPresetPicker bind:open={presetPickerOpen} />
