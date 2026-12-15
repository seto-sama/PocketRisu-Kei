<script lang="ts">
    import { language } from 'src/lang'
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import PluginSettings from './PluginSettings.svelte'
    import ModuleSettings from './Module/ModuleSettings.svelte'
    import { settingsMenu } from 'src/ts/stores.svelte'

    let { embedded = false }: { embedded?: boolean } = $props()
    let moduleMode = $state(0)
    // Settings search can switch tabs mid-edit; the next module tab should open on its list.
    $effect(() => {
        void settingsMenu.addon
        moduleMode = 0
    })
</script>

<SettingPage title={embedded ? undefined : moduleMode === 2 ? language.editModule : language.addons}>
    {#if moduleMode === 0}
        <SettingTabs
            tabs={[
                { label: language.plugin, value: 0 },
                { label: language.module.plural, value: 1 },
                { label: 'MCP', value: 2 },
            ]}
            bind:selected={settingsMenu.addon}
        />
    {/if}

    {#if settingsMenu.addon === 0}
        <PluginSettings embedded />
    {:else if settingsMenu.addon === 1}
        <ModuleSettings embedded view="modules" bind:mode={moduleMode} />
    {:else if settingsMenu.addon === 2}
        <ModuleSettings embedded view="mcp" bind:mode={moduleMode} />
    {/if}
</SettingPage>
