<script lang="ts">
    import type { SettingItem, SettingContext } from 'src/ts/setting/types'
    import type { Component } from 'svelte'
    import { customComponents, type CustomComponentProps } from 'src/ts/setting/customComponents'

    interface Props {
        item: SettingItem
        ctx: SettingContext
    }

    let { item }: Props = $props()
    let CustomComponent = $derived(
        item.componentId ? (customComponents[item.componentId] as Component<CustomComponentProps>) : null,
    )
</script>

{#if CustomComponent}
    <CustomComponent {...item.componentProps} />
{/if}
