<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte'
    import { updateTextThemeAndCSS } from 'src/ts/gui/colorscheme'
    import { effectiveTextThemeColors, textThemeColorKeys } from 'src/ts/gui/textTheme'
    import { beginPaletteEdit, commitPaletteEdit } from 'src/ts/gui/paletteUndo'
    import ColorInput from '../../../UI/components/ColorInput.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import { language } from 'src/lang'

    const labels = {
        FontColorStandard: 'normalText',
        FontColorItalic: 'italicText',
        FontColorBold: 'boldText',
        FontColorItalicBold: 'italicBoldText',
        FontColorQuote1: 'singleQuoteText',
        FontColorQuote2: 'doubleQuoteText',
    } as const

    const colors = $derived(
        effectiveTextThemeColors(DBState.db.textTheme, DBState.db.colorScheme.type, DBState.db.customTextTheme),
    )

    // Editing a built-in text theme forks it into custom, starting from the colors shown.
    function setColor(key: (typeof textThemeColorKeys)[number], value: string) {
        beginPaletteEdit()
        if (DBState.db.textTheme !== 'custom') {
            DBState.db.customTextTheme = { ...colors }
            DBState.db.textTheme = 'custom'
        }
        DBState.db.customTextTheme[key] = value
        updateTextThemeAndCSS()
    }
</script>

{#each textThemeColorKeys as key (key)}
    <SettingLayout variant="row" title={language[labels[key]]}>
        {#snippet control()}
            <div class="shrink-0">
                <ColorInput
                    bind:value={() => colors[key], value => setColor(key, value)}
                    onchange={commitPaletteEdit}
                />
            </div>
        {/snippet}
    </SettingLayout>
{/each}
