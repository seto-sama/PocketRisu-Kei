<script lang="ts">
  import { getChatBoundPersona } from 'src/ts/chatBindingState'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { DBState, overlayState } from 'src/ts/stores.svelte'
  import { language } from 'src/lang'
  import PresetBindingTrigger from '../UI/PresetBindingTrigger.svelte'
  import { bindPersonaToCurrentChat } from 'src/ts/chatBindings'

  const boundPersona = $derived(getChatBoundPersona(DBState.db, getCurrentChat()))
  const displayPersona = $derived(boundPersona ?? DBState.db.personas[DBState.db.selectedPersona])

  function handlePersonaBindClick() {
    overlayState.personaSelectCallback = bindPersonaToCurrentChat
    overlayState.personaListOpen = true
  }
</script>

<div class="text-[11px] text-subtext mt-4 px-1">{language.personaBindingLabel}</div>
<div class="mt-1">
  <PresetBindingTrigger
    label={language.personaBindingLabel}
    activeName={displayPersona?.name ?? 'User'}
    note={displayPersona?.note}
    state={boundPersona ? 'selected' : 'empty'}
    onOpen={handlePersonaBindClick}
  />
</div>
