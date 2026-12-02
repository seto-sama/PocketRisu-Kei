<script lang="ts">
    import { language } from 'src/lang';
    import { DBState } from 'src/ts/stores.svelte';
    import { changeColorScheme, colorSchemeList, colorSchemes } from 'src/ts/gui/colorscheme';
    import { withPaletteUndo } from 'src/ts/gui/paletteUndo';
    import Select from '../../../UI/components/Select.svelte';
    import SelectOption from '../../../UI/components/SelectOption.svelte';
    import Switch from '../../../UI/components/Switch.svelte';
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte';

    let showLegacy = $state(false);

    const onSchemeInputChange = (e: Event) => {
        const name = (e.target as HTMLInputElement).value;
        withPaletteUndo(() => changeColorScheme(name));
    };

    // Keep the selected legacy scheme visible even when legacy options are hidden.
    const visibleSchemes = $derived(
        colorSchemeList.filter(
            (scheme) =>
                !colorSchemes[scheme].legacy ||
                showLegacy ||
                scheme === DBState.db.colorSchemeName,
        ),
    );

    const optionLabel = (scheme: keyof typeof colorSchemes) => {
        const base =
            scheme === 'default'
                ? language.colorSchemeDefault
                : colorSchemes[scheme].label;
        return !colorSchemes[scheme].legacy ? base : `${base} (legacy)`;
    };
</script>

<SettingLayout variant="row" title={language.colorScheme} description={language.help.colorScheme}>
    {#snippet control()}
        <Select className="w-(--risu-control-width)" size="sm" value={DBState.db.colorSchemeName} onchange={onSchemeInputChange}>
            {#each visibleSchemes as scheme}
                <SelectOption value={scheme}>{optionLabel(scheme)}</SelectOption>
            {/each}
            <SelectOption value="custom">Custom</SelectOption>
        </Select>
    {/snippet}
</SettingLayout>

{#if DBState.db.colorSchemeName !== 'custom'}
    <SettingLayout variant="row" title={language.showLegacyColorSchemes}>
        {#snippet control()}
            <Switch checked={showLegacy} onCheckedChange={(c) => (showLegacy = c)} />
        {/snippet}
    </SettingLayout>
{/if}
