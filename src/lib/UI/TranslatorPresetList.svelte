<script lang="ts">
    import { language } from 'src/lang'
    import { DBState } from 'src/ts/stores.svelte'
    import { openSettings, SettingsRoute } from 'src/ts/routing'
    import type { TranslatorPreset } from 'src/ts/translator/presets'
    import PresetBindingTrigger from './PresetBindingTrigger.svelte'
    import TranslatorPresetPicker from './TranslatorPresetPicker.svelte'

    interface Props {
        value?: string
        onChange?: (value: string) => void
        showConfigure?: boolean
        compact?: boolean
        open?: boolean
        onConfigure?: () => void
    }

    let {
        value = $bindable(''),
        onChange = () => {},
        showConfigure = false,
        compact = false,
        open = $bindable(false),
        onConfigure = () => {},
    }: Props = $props()

    const presets = $derived(DBState.db.translatorPresets ?? [])
    const selectedItemIndex = $derived(presets.findIndex(preset => preset.id === value))
    const selectedPreset = $derived(selectedItemIndex >= 0 ? presets[selectedItemIndex] : undefined)

    function bindPreset(preset: TranslatorPreset | undefined) {
        if (!preset) return
        value = preset.id
        onChange(value)
    }

    function rebindDeleted(removed: TranslatorPreset) {
        if (value === removed.id) bindPreset(presets[DBState.db.translatorPresetId])
    }

    function configure() {
        open = false
        onConfigure()
        openSettings(SettingsRoute.Language)
    }
</script>

<TranslatorPresetPicker
    bind:open
    selectedIndex={selectedItemIndex}
    onSelect={index => bindPreset(presets[index])}
    onAdded={bindPreset}
    onDeleted={rebindDeleted}
    configure={showConfigure ? configure : undefined}
/>

<PresetBindingTrigger
    {compact}
    label={language.translationPrompt}
    activeName={selectedPreset?.name ?? language.modelPresetDeleted}
    onOpen={() => {
        open = true
    }}
    state={selectedPreset ? 'selected' : 'warning'}
/>
