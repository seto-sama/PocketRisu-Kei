<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte';
    import {
        changeColorSchemeType,
        updateColorScheme,
        type ColorScheme,
    } from 'src/ts/gui/colorscheme';
    import { beginPaletteEdit, commitPaletteEdit, withPaletteUndo } from 'src/ts/gui/paletteUndo';
    import ColorInput from '../../../UI/components/ColorInput.svelte';
    import Switch from '../../../UI/components/Switch.svelte';
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte';
    import { language } from 'src/lang';

    const colors = [
        'lightbg',
        'darkbg',
        'maintext',
        'subtext',
        'lightborderc',
        'darkborderc',
        'selected',
        'button',
        'white',
        'black',
        'danger',
        'highlight',
        'warning',
        'success',
        'primary',
        'accent',
        'scoped',
    ] as const;

    function setColor(key: typeof colors[number], value: string) {
        beginPaletteEdit();
        DBState.db.colorScheme[key] = value;
        updateColorScheme();
    }

    function setType(type: ColorScheme['type']) {
        withPaletteUndo(() => {
            changeColorSchemeType(type);
        });
    }
</script>

{#if DBState.db.colorSchemeName === 'custom'}
    <SettingLayout variant="row" title={language.darkMode} description={language.help.darkMode}>
        {#snippet control()}
            <Switch
                checked={DBState.db.colorScheme.type === 'dark'}
                onCheckedChange={(checked) => setType(checked ? 'dark' : 'light')}
            />
        {/snippet}
    </SettingLayout>

    {#each colors as color}
        <SettingLayout variant="row" title={language.colorSchemeLabels[color]}>
            {#snippet control()}
                <div class="shrink-0">
                    <ColorInput
                        bind:value={() => DBState.db.colorScheme[color], (value) => setColor(color, value)}
                        onchange={commitPaletteEdit}
                    />
                </div>
            {/snippet}
        </SettingLayout>
    {/each}
{/if}
