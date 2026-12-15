<script lang="ts">
    import { language } from '../../lang'
    import { DBState } from 'src/ts/stores.svelte'
    import Dialog from '../UI/components/Dialog.svelte'

    let { open = $bindable(true) }: { open?: boolean } = $props()
</script>

<Dialog bind:open size="sm" bodyClass="flex flex-col [overflow-wrap:anywhere]">
    {#snippet title()}
        {language.longTermMemory} {language.presets}
    {/snippet}
    {#each DBState.db.hypaV3Presets as preset, i}
        <button
            onclick={() => {
                DBState.db.hypaV3PresetId = i
                open = false
            }}
            class="flex items-center text-maintext border-t-1 border-solid border-0 border-darkborderc p-2 cursor-pointer"
            class:bg-selected={i === DBState.db.hypaV3PresetId}
        >
            <span class="overflow-x-auto whitespace-nowrap w-full text-left">
                <span class="font-medium">{preset.name}</span>
            </span>
        </button>
    {/each}
</Dialog>
