<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel } from 'src/ts/setting/utils'
  import Accordion from '../../UI/components/Accordion.svelte'
  import SettingRenderer from '../SettingRenderer.svelte'
  let { item, ctx }: SettingProps = $props()
</script>

<Accordion class="mt-2" name={getLabel(item)}>
  {#if item.options?.children}
    <SettingRenderer items={item.options.children} target={ctx.target} />
  {/if}
</Accordion>
