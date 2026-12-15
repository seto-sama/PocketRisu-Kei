<script lang="ts">
    import { language } from 'src/lang'
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import PresetHeader from '../../UI/components/PresetHeader.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import SettingRenderer from '../SettingRenderer.svelte'
    import { DBState, settingsMenu, overlayState } from 'src/ts/stores.svelte'
    import NotificationSoundSettings from './NotificationSoundSettings.svelte'
    import {
        displayOtherHomeItems,
        displayOtherChatItems,
        displayOtherQuoteItems,
        displaySizeSettingsItems,
        displayThemeGeneralSettingsItems,
        displayThemePaletteSettingsItems,
        displayThemeTextPaletteSettingsItems,
    } from 'src/ts/setting/displaySettingsData.svelte'
</script>

<SettingPage title={language.soundAndDisplay}>
    <PresetHeader
        label={language.currentThemePreset}
        activeName={DBState.db.themePresets?.[DBState.db.themePresetsId]?.name ?? 'Default'}
        onManage={() => (overlayState.themePresetListOpen = true)}
    />
    <SettingTabs
        tabs={[
            { label: language.theme, value: 0 },
            { label: language.sizeAndSpeed, value: 1 },
            { label: language.others, value: 2 },
            { label: language.soundAndNotification, value: 3 },
        ]}
        bind:selected={settingsMenu.display}
    />

    {#if settingsMenu.display === 0}
        <SettingLayout variant="section" title={language.normal} first>
            <SettingRenderer items={displayThemeGeneralSettingsItems} layout="row" />
        </SettingLayout>
        <SettingLayout variant="section" title={language.colorScheme}>
            <SettingRenderer items={displayThemePaletteSettingsItems} layout="row" />
        </SettingLayout>
        <SettingLayout variant="section" title={language.textColorPalette}>
            <SettingRenderer items={displayThemeTextPaletteSettingsItems} layout="row" />
        </SettingLayout>
    {:else if settingsMenu.display === 1}
        <SettingRenderer items={displaySizeSettingsItems} layout="row" />
    {:else if settingsMenu.display === 2}
        <SettingLayout variant="section" title={language.sectionHomeList} first>
            <SettingRenderer items={displayOtherHomeItems} layout="row" />
        </SettingLayout>
        <SettingLayout variant="section" title={language.sectionChatView}>
            <SettingRenderer items={displayOtherChatItems} layout="row" />
        </SettingLayout>
        <SettingLayout variant="section" title={language.sectionQuotes}>
            <SettingRenderer items={displayOtherQuoteItems} layout="row" />
        </SettingLayout>
    {:else if settingsMenu.display === 3}
        <NotificationSoundSettings embedded />
    {/if}
</SettingPage>
