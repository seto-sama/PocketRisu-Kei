<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte';
    import {
        changeColorSchemeType,
        updateColorScheme,
    } from 'src/ts/gui/colorscheme';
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
</script>

{#if DBState.db.colorSchemeName === 'custom'}
    <SettingLayout variant="row" title={language.darkMode} description={language.help.darkMode}>
        {#snippet control()}
            <Switch
                checked={DBState.db.colorScheme.type === 'dark'}
                onCheckedChange={(checked) => changeColorSchemeType(checked ? 'dark' : 'light')}
            />
        {/snippet}
    </SettingLayout>

    {#each colors as color}
        <SettingLayout variant="row" title={language.colorSchemeLabels[color]}>
            {#snippet control()}
                <div class="shrink-0">
                    <ColorInput bind:value={DBState.db.colorScheme[color]} oninput={updateColorScheme} />
                </div>
            {/snippet}
        </SettingLayout>
    {/each}
{/if}
