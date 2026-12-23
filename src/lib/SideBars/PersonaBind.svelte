<script lang="ts">
  import { getChatBoundPersona } from 'src/ts/chatBindingState'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { DBState, overlayState } from 'src/ts/stores.svelte'
  import { language } from 'src/lang'
  import Button from '../UI/components/Button.svelte'
  import { bindPersonaToCurrentChat } from 'src/ts/chatBindings'

  const boundPersona = $derived(getChatBoundPersona(DBState.db, getCurrentChat()))
  const displayPersona = $derived(boundPersona ?? DBState.db.personas[DBState.db.selectedPersona])

  function handlePersonaBindClick() {
    overlayState.personaSelectCallback = bindPersonaToCurrentChat
    overlayState.personaListOpen = true
  }
</script>

<div class="text-[11px] text-subtext mt-4 px-1">{language.personaBindingLabel}</div>
<div class="flex gap-1 mt-1 items-stretch">
  <Button
    className={`flex-1 min-w-0 justify-start ${boundPersona ? 'border-selected text-maintext' : 'text-subtext opacity-75 risu-interactive-reveal'}`}
    onclick={handlePersonaBindClick}
  >
    <span class="flex min-w-0 items-baseline gap-1.5">
      <span class="truncate">{displayPersona?.name ?? 'User'}</span>
      {#if displayPersona?.note}
        <span class="truncate text-xs opacity-60">({displayPersona.note})</span>
      {/if}
    </span>
  </Button>
</div>
