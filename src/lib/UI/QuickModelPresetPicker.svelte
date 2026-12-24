<script lang="ts">
  import { DBState, overlayState } from 'src/ts/stores.svelte'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { selectModelPreset } from 'src/ts/chatBindings'
  import { getEffectiveModelBinding } from 'src/ts/chatBindingState'
  import ModelPresetList from './ModelPresetList.svelte'

  interface Props {
    open?: boolean
  }
  let { open = $bindable(false) }: Props = $props()
  const slot = $derived(overlayState.modelPresetListTarget.slot)
  const chat = $derived(overlayState.modelPresetListTarget.global ? null : getCurrentChat())
  const binding = $derived(getEffectiveModelBinding(DBState.db, chat))
  const activePresetId = $derived({ ...binding, ...binding?.aux }[slot] ?? '')
</script>

<ModelPresetList
  pickerOnly
  blankable={slot !== 'main' && slot !== 'sub'}
  bind:open
  value={activePresetId}
  onChange={id => selectModelPreset(id, slot, chat)}
/>
