<script lang="ts">
    import { CreativeCommonsIcon } from "@lucide/svelte";
    import { CCLicenseData } from "src/ts/licenses";
    import { openURL } from "src/ts/globalApi.svelte";
    import Button from "../components/Button.svelte";
    import Tooltip from "../components/Tooltip.svelte";
    import { language } from "src/lang";

    interface Props {
        license?: string;
    }

    let { license = "" }: Props = $props();
    const data = $derived(Object.hasOwn(CCLicenseData, license) ? CCLicenseData[license] : undefined);
</script>

{#if data}
    <Tooltip>
        {#snippet trigger(props)}
            <Button
                {...props}
                variant="link"
                size="sm"
                className="px-0"
                onclick={() => {
                    openURL(`https://creativecommons.org/licenses/${data.terms}/4.0/`)
                }}
            >
                <CreativeCommonsIcon />
                {language.realmLicense.licensedWith(data.label)}
            </Button>
        {/snippet}
        {language.realmLicense.description(language.realmLicense.terms[data.terms])}
        {#if data.privatePrompts}{language.realmLicense.privatePrompts}{/if}
        {language.realmLicense.textOnly}
    </Tooltip>
{/if}
