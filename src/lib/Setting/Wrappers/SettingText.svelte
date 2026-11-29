<script lang="ts">
    import type { SettingItem, SettingContext } from 'src/ts/setting/types';
    import { getLabel, getSettingValue, setSettingValue } from 'src/ts/setting/utils';
    import { untrack } from 'svelte';
    import Input from '../../UI/components/Input.svelte';
    import Combobox from '../../UI/components/Combobox.svelte';
    import Help from 'src/lib/Others/Help.svelte';
    import SettingItemRow from './SettingItemRow.svelte';

    interface Props {
        item: SettingItem;
        ctx: SettingContext;
    }

    let { item, ctx }: Props = $props();

    let localValue: any = $derived(getSettingValue(item, ctx));
    let suggestions = $derived(item.options?.suggestions ?? []);

    function commitValue(val: string) {
        untrack(() => {
            if (val !== getSettingValue(item, ctx)) {
                setSettingValue(item, val, ctx);
            }
        });
    }
</script>

{#if ctx.layout === 'row'}
    <SettingItemRow {item} compact={ctx.compact}>
        {#snippet control()}
            {#if suggestions.length > 0 && !item.options?.hideText}
                <Combobox
                    containerClassName="w-(--risu-control-width)"
                    className="h-8 w-full text-sm"
                    size="sm"
                    options={suggestions}
                    bind:value={localValue}
                    placeholder={item.options?.placeholder}
                    oncommit={() => commitValue(localValue)}
                />
            {:else}
                <Input
                    className="h-8 w-(--risu-control-width) text-sm"
                    size="sm"
                    bind:value={localValue}
                    placeholder={item.options?.placeholder}
                    hideText={item.options?.hideText}
                    commitMode={item.options?.commitMode ?? 'blur'}
                    debounceMs={item.options?.debounceMs}
                    oncommit={commitValue}
                />
            {/if}
        {/snippet}
    </SettingItemRow>
{:else}
    <span class="text-maintext {item.classes ?? ''}" data-setting-id={item.id}>
        {getLabel(item)}
        {#if item.helpKey}<Help key={item.helpKey as any}/>{/if}
    </span>
    {#if suggestions.length > 0 && !item.options?.hideText}
        <Combobox
            className="mt-2"
            marginBottom={true}
            options={suggestions}
            bind:value={localValue}
            placeholder={item.options?.placeholder}
            oncommit={() => commitValue(localValue)}
        />
    {:else}
        <Input
            className="mt-2"
            marginBottom={true}
            bind:value={localValue}
            placeholder={item.options?.placeholder}
            hideText={item.options?.hideText}
            commitMode={item.options?.commitMode ?? 'blur'}
            debounceMs={item.options?.debounceMs}
            oncommit={commitValue}
        />
    {/if}
{/if}
