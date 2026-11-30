<script lang="ts">
    import type { triggerscript } from "src/ts/storage/database.svelte";
    import type { triggerCode } from "src/ts/process/triggers";
    import { language } from "src/lang";
    import { alertConfirm } from "src/ts/alert.svelte";
    import Textarea from "../../UI/components/Textarea.svelte";
    import ChoiceGroup from "../../UI/components/ChoiceGroup.svelte";
    import type { Snippet } from "svelte";
    import { createDefaultV2Triggers, getDisplayedTriggerScriptMode, getTriggerScriptMode } from "./triggerScriptMode";
    import { hasDeprecatedTriggerV2, migrateTriggersToCurrentV2 } from "src/ts/process/triggerDeprecatedV2Migration";

    interface Props {
        value?: triggerscript[];
        lowLevelAble?: boolean;
        header?: Snippet;
    }

    let { value = $bindable([]), lowLevelAble = false, header }: Props = $props();
    let triggerMode = $derived(getTriggerScriptMode(value))
    let displayedTriggerMode = $derived(getDisplayedTriggerScriptMode(value))
    let needsV2Projection = $derived(triggerMode === 'v1' || hasDeprecatedTriggerV2(value))
    let projectedV2Value = $state<triggerscript[]>([])
    let projectionSource = $state.raw<triggerscript[] | null>(null)
    let projectionBaseline = $state('')
    let triggerV2LoadRevision = $state(0)
    let triggerV2ListPromise: Promise<typeof import("./TriggerV2List.svelte").default> | null = null
    let retryLabel = $derived((language as unknown as Record<string, string>).retry ?? 'Retry')

    const loadTriggerV2List = async (_revision: number) => {
        try {
            triggerV2ListPromise ??= import("./TriggerV2List.svelte").then(m => m.default)
            return await triggerV2ListPromise
        } catch (error) {
            triggerV2ListPromise = null
            throw error
        }
    }

    const retryTriggerV2Load = () => {
        triggerV2ListPromise = null
        triggerV2LoadRevision += 1
    }

    // Legacy data is projected into the current V2 editor without changing storage.
    // The first actual editor mutation commits that projection.
    $effect(() => {
        if (!needsV2Projection) {
            projectionSource = null
            return
        }
        if (projectionSource === value) return
        projectionSource = value
        projectedV2Value = migrateTriggersToCurrentV2(value)
        projectionBaseline = JSON.stringify(projectedV2Value)
    })

    $effect(() => {
        if (!needsV2Projection || !projectionSource) return
        const current = JSON.stringify(projectedV2Value)
        if (current === projectionBaseline) return
        projectionBaseline = current
        value = structuredClone(projectedV2Value)
        projectionSource = null
    })
    const selectedMode = $derived(displayedTriggerMode === 'v2' ? 'v2' : triggerMode === 'lua' ? 'lua' : '')

    async function switchMode(mode: string) {
        if (mode === 'v2') {
            if (needsV2Projection || value?.[0]?.effect?.[0]?.type === 'v2Header') return
            if (!await alertConfirm(language.triggerSwitchWarn)) return
            value = createDefaultV2Triggers()
        } else if (mode === 'lua') {
            if (value?.[0]?.effect?.[0]?.type === 'triggerlua') return
            if (value && value.length > 0 && !await alertConfirm(language.triggerSwitchWarn)) return
            value = [{
                comment: "",
                type: "start",
                conditions: [],
                effect: [{
                    type: "triggerlua",
                    code: ""
                }]
            }]
        }
    }
</script>

<div class="mt-2 flex items-center gap-2">
    {#if header}
        <div class="min-w-0">
            {@render header()}
        </div>
    {/if}
    <ChoiceGroup
        variant="segment"
        size="sm"
        className={header ? 'ml-auto' : ''}
        bind:value={() => selectedMode, (mode) => { void switchMode(mode) }}
        options={[
            { value: 'v2', label: 'V2' },
            { value: 'lua', label: 'Lua' },
        ]}
    />
</div>
{#if triggerMode === 'lua'}
    <Textarea margin="both" autocomplete="off" bind:value={(value[0].effect[0] as triggerCode).code}></Textarea>
{:else if displayedTriggerMode === 'v2'}
    {#await loadTriggerV2List(triggerV2LoadRevision)}
        <div class="mt-2 text-sm text-subtext">{language.loading}</div>
    {:then TriggerV2List}
        {#if needsV2Projection}
            <TriggerV2List bind:value={projectedV2Value} undoSource={value} lowLevelAble={lowLevelAble}/>
        {:else}
            <TriggerV2List bind:value={value} lowLevelAble={lowLevelAble}/>
        {/if}
    {:catch error}
        <div class="mt-2 flex items-center gap-2 text-sm text-danger">
            <span>{String(error)}</span>
            <button class="rounded-md border border-darkborderc px-2 py-1 text-maintext risu-interactive-border" onclick={retryTriggerV2Load}>
                {retryLabel}
            </button>
        </div>
    {/await}
{:else}
    <Textarea margin="both" autocomplete="off" bind:value={(value[0].effect[0] as triggerCode).code}></Textarea>
{/if}
