<script lang="ts">
  import { DBState, selIdState } from 'src/ts/stores.svelte'
  import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
  import { ensureModelBinding, getEffectiveModelBinding } from 'src/ts/chatBindingState'
  import ModelPresetList from './ModelPresetList.svelte'

  interface Props {
    open?: boolean
  }
  let { open = $bindable(false) }: Props = $props()
  const currentChat = $derived(
    DBState.db.characters[selIdState.selId]?.chats?.[getChatPage(DBState.db.characters[selIdState.selId])],
  )
  const activePresetId = $derived(getEffectiveModelBinding(DBState.db, currentChat)?.main ?? '')

  function selectPreset(id: string) {
    const global = DBState.db.showModelInSidebar === false
    if (global || currentChat) ensureModelBinding(DBState.db, global ? undefined : currentChat).main = id
  }
</script>

<ModelPresetList pickerOnly bind:open value={activePresetId} onChange={selectPreset} />
