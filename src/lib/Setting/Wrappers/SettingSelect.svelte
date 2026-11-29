<script lang="ts">
    import type { SettingItem, SettingContext } from 'src/ts/setting/types';
    import { getLabel, getSettingValue, setSettingValue } from 'src/ts/setting/utils';
    import { untrack } from 'svelte';
    import Select from '../../UI/components/Select.svelte';
    import SelectOption from '../../UI/components/SelectOption.svelte';
    import Help from 'src/lib/Others/Help.svelte';
    import SettingItemRow from './SettingItemRow.svelte';
    import { language } from 'src/lang';

    interface Props {
        item: SettingItem;
        ctx: SettingContext;
    }

    let { item, ctx }: Props = $props();

    let localValue: any = $derived(getSettingValue(item, ctx));

    function commitValue(val: any) {
        localValue = val;
        untrack(() => {
            if (val !== getSettingValue(item, ctx)) {
                setSettingValue(item, val, ctx);
            }
        });
    }

    // Process options to support labelKey translation and conditional rendering
    let processedOptions = $derived((item.options?.selectOptions ?? []).filter(opt => !opt.condition || opt.condition(ctx)));

    // Reset value if current selection becomes hidden.
    // Falls back to the first option (treated as the default by convention — see SelectOption).
    $effect(() => {
        const currentValue = untrack(() => localValue);
        if (processedOptions.length > 0 && currentValue !== undefined && !processedOptions.some(o => o.value === currentValue)) {
            commitValue(processedOptions[0].value);
        }
    });
</script>

{#if ctx.layout === 'row'}
    <SettingItemRow {item} compact={ctx.compact}>
        {#snippet control()}
            <Select className="w-(--risu-control-width)" size="sm" bind:value={() => localValue, commitValue}>
                {#each processedOptions as opt}
                    <SelectOption value={opt.value}>
                        {opt.labelKey ? (language as any)[opt.labelKey] : opt.label}
                    </SelectOption>
                {/each}
            </Select>
        {/snippet}
    </SettingItemRow>
{:else}
    <span class="text-maintext {item.classes ?? 'mt-4'}" data-setting-id={item.id}>
        {getLabel(item)}
        {#if item.helpKey}<Help key={item.helpKey as any}/>{/if}
    </span>
    <Select className="mt-2 mb-4" bind:value={() => localValue, commitValue}>
        {#each processedOptions as opt}
            <SelectOption value={opt.value}>
                {opt.labelKey ? (language as any)[opt.labelKey] : opt.label}
            </SelectOption>
        {/each}
    </Select>
{/if}
