<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import type { Component } from 'svelte'
  import { customComponents, type CustomComponentProps } from 'src/ts/setting/customComponents'
  let { item }: SettingProps = $props()
  let CustomComponent = $derived(
    item.componentId ? (customComponents[item.componentId] as Component<CustomComponentProps>) : null,
  )
</script>

{#if CustomComponent}
  <CustomComponent {...item.componentProps} />
{/if}
