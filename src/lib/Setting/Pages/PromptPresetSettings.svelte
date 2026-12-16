<script lang="ts">
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import PresetHeader from '../../UI/components/PresetHeader.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import SettingRenderer from '../SettingRenderer.svelte'
    import PromptSettings from './PromptSettings.svelte'
    import PromptRegexBlock from './PromptPreset/PromptRegexBlock.svelte'
    import { language } from 'src/lang'
    import { DBState, overlayState, settingsMenu } from 'src/ts/stores.svelte'
    import { promptPresetPromptItems, promptPresetParameterItems } from 'src/ts/setting/promptPresetSettingsData.svelte'
    import type { SettingItem } from 'src/ts/setting/types'
    import { notifyError } from 'src/ts/alert.svelte'
    import { selectSingleImageFile } from 'src/ts/util'
    import Button from '../../UI/components/Button.svelte'
    import { ImageIcon, XIcon } from '@lucide/svelte'

    const activePresetId = $derived(DBState.db.activePromptPresetId)
    const activePreset = $derived(DBState.db.botPresets.find(preset => preset.id === activePresetId))
    const basicInfoItems: SettingItem[] = [
        {
            id: 'promptPreset.name',
            type: 'text',
            labelKey: 'name',
            bindPath: 'name',
            options: { defaultValue: '' },
        },
    ]

    async function uploadIcon() {
        const targetPresetId = DBState.db.activePromptPresetId
        if (!targetPresetId) return
        const selected = await selectSingleImageFile()
        if (!selected) return
        const url = URL.createObjectURL(new Blob([selected.data as BlobPart]))
        try {
            const image = new Image()
            image.src = url
            await image.decode()
            const targetPreset = DBState.db.botPresets.find(preset => preset.id === targetPresetId)
            if (!targetPreset) return
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 48
            const context = canvas.getContext('2d')
            if (!context) throw new Error('Unable to get 2D context')
            context.drawImage(image, 0, 0, canvas.width, canvas.height)
            targetPreset.image = canvas.toDataURL('image/jpeg', 0.7)
        } catch (error) {
            notifyError(error, { description: selected.name, source: 'uploadIcon' })
        } finally {
            URL.revokeObjectURL(url)
        }
    }
</script>

<SettingPage title={language.promptPresetMenu}>
    <PresetHeader
        label={language.currentPromptPreset}
        activeName={activePreset?.name ?? '—'}
        onManage={() => (overlayState.presetListOpen = true)}
    />
    <SettingTabs
        tabs={[
            { label: language.presetGeneral, value: 0 },
            { label: language.prompt, value: 1 },
            { label: language.advancedSettings, value: 2 },
            { label: language.regexScript, value: 3 },
        ]}
        bind:selected={settingsMenu.promptPreset}
    />

    {#if settingsMenu.promptPreset === 0}
        <SettingLayout variant="section" title={language.basicInfo} first>
            <div class="[&>*:first-child]:border-t-0">
                {#if activePreset}
                    <SettingRenderer items={basicInfoItems} layout="row" target={activePreset} />
                {/if}
                <SettingLayout variant="row" title={language.icon}>
                    {#snippet control()}
                        <div class="flex items-center gap-2">
                            {#if activePreset?.image}
                                <img
                                    src={activePreset.image}
                                    alt=""
                                    class="h-8 w-8 rounded object-cover border border-darkborderc"
                                    decoding="async"
                                />
                            {/if}
                            <Button
                                variant="outline"
                                size="sm"
                                onclick={uploadIcon}
                                disabled={!activePreset}
                                data-file-picker
                            >
                                <ImageIcon />
                                {activePreset?.image ? language.edit : language.select}
                            </Button>
                            {#if activePreset?.image}
                                <Button
                                    variant="destructive"
                                    size="icon-sm"
                                    onclick={() => {
                                        if (activePreset) activePreset.image = undefined
                                    }}
                                    aria-label={language.iconRemove}
                                >
                                    <XIcon />
                                </Button>
                            {/if}
                        </div>
                    {/snippet}
                </SettingLayout>
            </div>
        </SettingLayout>
        <SettingLayout variant="section" title={language.parameters}>
            <SettingRenderer items={promptPresetParameterItems} layout="row" />
        </SettingLayout>
    {:else if settingsMenu.promptPreset === 1}
        <SettingRenderer items={promptPresetPromptItems} />
    {:else if settingsMenu.promptPreset === 2}
        <SettingLayout variant="section" title={language.presetPromptProcessing} first>
            <PromptSettings subMenu={1} />
        </SettingLayout>
    {:else if settingsMenu.promptPreset === 3}
        <PromptRegexBlock />
    {/if}
</SettingPage>
