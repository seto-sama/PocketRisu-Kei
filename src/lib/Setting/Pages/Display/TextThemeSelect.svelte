<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte';
    import { updateTextThemeAndCSS } from 'src/ts/gui/colorscheme';
    import { withPaletteUndo } from 'src/ts/gui/paletteUndo';
    import Select from '../../../UI/components/Select.svelte';
    import SelectOption from '../../../UI/components/SelectOption.svelte';
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte';
    import { language } from 'src/lang';

    function onchange(e: Event) {
        const theme = (e.target as HTMLSelectElement).value;
        withPaletteUndo(() => {
            DBState.db.textTheme = theme;
            updateTextThemeAndCSS();
        });
    }
</script>

<SettingLayout variant="row" title={language.textColor} description={language.help.textColor}>
    {#snippet control()}
        <Select className="w-(--risu-control-width)" size="sm" value={DBState.db.textTheme} {onchange}>
            <SelectOption value="standard">{language.classicRisu}</SelectOption>
            <SelectOption value="highcontrast">{language.highcontrast}</SelectOption>
            <SelectOption value="custom">Custom</SelectOption>
        </Select>
    {/snippet}
</SettingLayout>
