<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte';
    import { updateTextThemeAndCSS } from 'src/ts/gui/colorscheme';
    import { beginPaletteEdit, commitPaletteEdit } from 'src/ts/gui/paletteUndo';
    import ColorInput from '../../../UI/components/ColorInput.svelte';
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte';
    import { language } from 'src/lang';

    const colors = [
        ['FontColorStandard', 'normalText'],
        ['FontColorItalic', 'italicText'],
        ['FontColorBold', 'boldText'],
        ['FontColorItalicBold', 'italicBoldText'],
        ['FontColorQuote1', 'singleQuoteText'],
        ['FontColorQuote2', 'doubleQuoteText'],
    ] as const;

    function setColor(key: typeof colors[number][0], value: string) {
        beginPaletteEdit();
        DBState.db.customTextTheme[key] = value;
        updateTextThemeAndCSS();
    }
</script>

{#if DBState.db.textTheme === 'custom'}
    {#each colors as color}
        <SettingLayout variant="row" title={language[color[1]]}>
            {#snippet control()}
                <div class="shrink-0">
                    <ColorInput
                        bind:value={() => DBState.db.customTextTheme[color[0]], (value) => setColor(color[0], value)}
                        onchange={commitPaletteEdit}
                    />
                </div>
            {/snippet}
        </SettingLayout>
    {/each}
{/if}
