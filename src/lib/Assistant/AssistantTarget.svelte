<script lang="ts">
  import { language } from 'src/lang'
  import { notifyWarning } from 'src/ts/alert.svelte'
  import { targetName } from 'src/ts/assistant/context'
  import { settingLink } from 'src/ts/assistant/settingLinks'
  import type { Proposal } from 'src/ts/assistant/types'
  import { navigateToRequestStatusChat } from 'src/ts/status/requestStatusNavigation'
  import { overlayState, uiState } from 'src/ts/stores.svelte'

  let { at, target }: Pick<Proposal, 'at'> & { target?: string } = $props()

  const setting = $derived(target && !at?.scope ? settingLink(target) : undefined)
  const name = $derived(setting?.name ?? (at && targetName(at)))

  function open() {
    if (setting) setting.open()
    else if (navigateToRequestStatusChat(at.roomId, at.characterId)) uiState.chatDeselected = false
    else return notifyWarning(language.assistant.stale)
    if (overlayState.assistantFullscreen) overlayState.assistantOpen = false
  }
</script>

{#if name}
  <button
    type="button"
    class="block w-full truncate border-b border-darkborderc px-2 py-1 text-left text-xs text-subtext hover:text-maintext hover:underline"
    title={name}
    onclick={open}
  >
    {name}
  </button>
{/if}
