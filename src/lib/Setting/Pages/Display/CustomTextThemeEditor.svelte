<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte';
    import { updateTextThemeAndCSS } from 'src/ts/gui/colorscheme';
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
</script>

{#if DBState.db.textTheme === 'custom'}
    {#each colors as color}
        <SettingLayout variant="row" title={language[color[1]]}>
            {#snippet control()}
                <div class="shrink-0">
                    <ColorInput
                        bind:value={DBState.db.customTextTheme[color[0]]}
                        oninput={updateTextThemeAndCSS}
                    />
                </div>
            {/snippet}
        </SettingLayout>
    {/each}
{/if}
