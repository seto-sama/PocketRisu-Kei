<script lang="ts">
    import { PackageIcon, SailboatIcon } from "@lucide/svelte";
    import { QuickSettings } from "src/ts/stores.svelte";
    import OtherBotSettings from "../Setting/Pages/OtherBotSettings.svelte";
    import AddonSettings from "../Setting/Pages/AddonSettings.svelte";
    import IconTabs from "../UI/components/IconTabs.svelte";
    import { language } from "src/lang";

    const tabs = $derived([
        { value: "0", icon: SailboatIcon, label: language.otherBots },
        { value: "1", icon: PackageIcon, label: language.addons },
    ]);
</script>

<IconTabs value={String(QuickSettings.index)} {tabs} onValueChange={(value) => QuickSettings.index = Number(value)} />

<div class="relative flex flex-col text-maintext rs-setting-cont-5">
    {#if QuickSettings.index === 0}
        <OtherBotSettings embedded />
    {:else if QuickSettings.index === 1}
        <AddonSettings embedded />
    {/if}
</div>
