<script lang="ts">
    import SettingRenderer from '../SettingRenderer.svelte'
    import {
        accessibilityEditingItems,
        accessibilityScrollItems,
        accessibilityChatPanelItems,
        accessibilityInputItems,
        accessibilityMenuBarItems,
        accessibilityOtherItems,
    } from 'src/ts/setting/accessibilitySettingsData'
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import { language } from 'src/lang'
    import { settingsMenu } from 'src/ts/stores.svelte'
</script>

<SettingPage title={language.accessibility}>
    <SettingTabs
        tabs={[
            { label: language.accTabEditing, value: 0 },
            { label: language.accTabScroll, value: 1 },
            { label: language.accTabSidebar, value: 2 },
            { label: language.others, value: 3 },
        ]}
        bind:selected={settingsMenu.accessibility}
    />

    {#if settingsMenu.accessibility === 0}
        <SettingRenderer items={accessibilityEditingItems} layout="row" />
    {:else if settingsMenu.accessibility === 1}
        <SettingRenderer items={accessibilityScrollItems} layout="row" />
    {:else if settingsMenu.accessibility === 2}
        <h3 class="text-base font-bold mt-2 mb-1">{language.accSectionChatPanel}</h3>
        <SettingRenderer items={accessibilityChatPanelItems} layout="row" />
        <h3 class="text-base font-bold mt-8 mb-1">{language.accSectionInput}</h3>
        <SettingRenderer items={accessibilityInputItems} layout="row" />
        <h3 class="text-base font-bold mt-8 mb-1">{language.accSectionMenuBar}</h3>
        <SettingRenderer items={accessibilityMenuBarItems} layout="row" />
    {:else if settingsMenu.accessibility === 3}
        <SettingRenderer items={accessibilityOtherItems} layout="row" />
    {/if}
</SettingPage>
