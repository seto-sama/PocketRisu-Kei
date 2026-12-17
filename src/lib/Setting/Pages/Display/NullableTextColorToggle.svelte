<script lang="ts">
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import ColorInput from '../../../UI/components/ColorInput.svelte'
  import Switch from '../../../UI/components/Switch.svelte'

  interface Props {
    field: 'textScreenColor' | 'textBorderColor'
    // Without one, the color is always on.
    toggleField?: 'textBorder'
    defaultColor: string
  }
  let { field, toggleField, defaultColor }: Props = $props()
  const enabled = $derived(!toggleField || !!DBState.db[toggleField])
  $effect(() => {
    if (enabled && !DBState.db[field]) DBState.db[field] = defaultColor
  })
</script>

<div class="flex items-center gap-2">
  {#if enabled}<ColorInput bind:value={DBState.db[field]} />{/if}
  {#if toggleField}<Switch bind:checked={DBState.db[toggleField]} ariaLabel={language[toggleField]} />{/if}
</div>
