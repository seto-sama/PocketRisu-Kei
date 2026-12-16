<script lang="ts">
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import SystemDashboard from './SystemDashboard.svelte'
    import SystemBackup from './SystemBackup.svelte'
    import PluginStorageViewer from './PluginStorageViewer.svelte'
    import { settingsMenu } from 'src/ts/stores.svelte'
    import { language } from 'src/lang'
</script>

<SettingPage title={language.storageManagement}>
    <SettingTabs
        tabs={[
            { label: language.systemDashboard, value: 0 },
            { label: language.systemBackups, value: 1 },
            { label: language.pluginStorageTab, value: 2 },
        ]}
        bind:selected={settingsMenu.system}
    />

    {#if settingsMenu.system === 0}
        <SystemDashboard />
    {:else if settingsMenu.system === 1}
        <SystemBackup />
    {:else if settingsMenu.system === 2}
        <PluginStorageViewer />
    {/if}
</SettingPage>
