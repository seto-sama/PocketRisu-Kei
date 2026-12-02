<script lang="ts">
    import type { SettingItem, SettingContext } from 'src/ts/setting/types';
    import { DBState } from 'src/ts/stores.svelte';
    import { settingRegistry } from 'src/ts/setting/settingRegistry';
    import { checkCondition } from 'src/ts/setting/utils';

    interface Props {
        items: SettingItem[];
        target?: object;
        layout?: 'stacked' | 'row' | 'block';
        hideFirstDivider?: boolean;
        compact?: boolean;
    }

    let { items, target, layout = 'stacked', hideFirstDivider = true, compact = false }: Props = $props();

    let ctx: SettingContext = $derived({
        db: DBState.db,
        target,
        layout,
        compact,
    });
</script>

{#snippet itemList()}
    {#each items as item (item.id)}
        {#if checkCondition(item, ctx)}
            {const Component = $derived(settingRegistry[item.type])}
            {#if Component}
                <Component {item} {ctx} />
            {:else}
                <div class="text-danger text-xs mt-2">Unknown setting type: {item.type}</div>
            {/if}
        {/if}
    {/each}
{/snippet}

{#if layout === 'row'}
    <!-- Custom items lack borders, so row dividers come from the following setting. -->
    <div class={hideFirstDivider ? '[&>*:first-child]:border-t-0' : ''}>
        {@render itemList()}
    </div>
{:else if layout === 'block'}
    <div class={hideFirstDivider ? '[&>*:first-child]:border-t-0' : ''}>
        {@render itemList()}
    </div>
{:else}
    {@render itemList()}
{/if}
