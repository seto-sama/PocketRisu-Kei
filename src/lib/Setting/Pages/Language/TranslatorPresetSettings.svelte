<script lang="ts">
    import { language } from 'src/lang'
    import TranslatorPresetPicker from 'src/lib/UI/TranslatorPresetPicker.svelte'
    import PresetHeader from '../../../UI/components/PresetHeader.svelte'
    import SettingRenderer from '../../SettingRenderer.svelte'
    import type { SettingItem } from 'src/ts/setting/types'
    import { DBState } from 'src/ts/stores.svelte'
    import { defaultTranslatorPrompt, syncCurrentTranslatorPresetToLegacyFields } from 'src/ts/translator/presets'

    let pickerOpen = $state(false)

    const activePreset = $derived(DBState.db.translatorPresets?.[DBState.db.translatorPresetId])
    const activePresetItems = $derived.by((): SettingItem[] =>
        activePreset
            ? [
                  {
                      id: 'translatorPreset.prompt',
                      type: 'textarea',
                      labelKey: 'translatorPrompt',
                      helpKey: 'translatorPrompt',
                      bindPath: 'prompt',
                      onChange: () => syncCurrentTranslatorPresetToLegacyFields(DBState.db),
                      options: { placeholder: defaultTranslatorPrompt },
                  },
              ]
            : [],
    )
</script>

<div class="flex items-center justify-between gap-3 py-3 border-t border-darkborderc">
    <div class="flex flex-col gap-0.5 min-w-0">
        <span class="text-sm text-maintext">{language.presets}</span>
        <span class="text-xs text-subtext">{language.help.translatorPreset}</span>
    </div>
    <PresetHeader
        compact
        label={language.presets}
        activeName={activePreset?.name ?? 'Default'}
        onManage={() => (pickerOpen = true)}
    />
</div>

{#if activePreset}
    <SettingRenderer items={activePresetItems} target={activePreset} layout="row" hideFirstDivider={false} />
{/if}

<TranslatorPresetPicker bind:open={pickerOpen} />
