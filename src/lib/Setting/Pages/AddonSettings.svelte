<script lang="ts">
    import { language } from "src/lang";
    import SettingPage from "../../UI/components/SettingPage.svelte";
    import SettingTabs from "../../UI/components/SettingTabs.svelte";
    import PluginSettings from "./PluginSettings.svelte";
    import ModuleSettings from "./Module/ModuleSettings.svelte";
    import { settingsMenu } from "src/ts/stores.svelte";

    let { embedded = false }: { embedded?: boolean } = $props();
</script>

<SettingPage title={embedded ? undefined : language.addons}>
    <SettingTabs
        tabs={[
            { label: language.plugin, value: 0 },
            { label: language.modules, value: 1 },
            { label: 'MCP', value: 2 },
        ]}
        bind:selected={settingsMenu.addon}
    />

    {#if settingsMenu.addon === 0}
        <PluginSettings embedded />
    {:else if settingsMenu.addon === 1}
        <ModuleSettings embedded view="modules" />
    {:else if settingsMenu.addon === 2}
        <ModuleSettings embedded view="mcp" />
    {/if}
</SettingPage>
