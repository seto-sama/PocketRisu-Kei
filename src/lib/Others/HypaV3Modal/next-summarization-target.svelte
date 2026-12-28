<script lang="ts">
  import { language } from 'src/lang'
  import { getFirstMessage, getNextSummarizationTarget } from './utils'
  import Textarea from '../../UI/components/Textarea.svelte'
  let nextTarget = $derived(getNextSummarizationTarget())
</script>

<div class="mt-2 sm:mt-4">
  {#await nextTarget then nextMessage}
    {#if nextMessage}
      {const chatId = $derived(
        nextMessage.chatId === 'first' ? language.hypaV3Modal.nextSummarizationFirstMessageLabel : nextMessage.chatId,
      )}
      <div class="mb-2 text-sm text-subtext sm:mb-4">
        {language.hypaV3Modal.nextSummarizationLabel.replace('{0}', chatId)}
      </div>

      <Textarea fullwidth actionBar className="bg-darkbg" readonly value={nextMessage.data} />
    {:else}
      <span class="text-sm text-danger">{language.hypaV3Modal.nextSummarizationNoMessagesFoundLabel}</span>
    {/if}
  {:catch error}
    <span class="text-sm text-danger">
      {language.hypaV3Modal.nextSummarizationLoadingError.replace('{0}', error.message)}
    </span>
  {/await}
</div>

<div class="mt-2 sm:mt-4">
  {#if !getFirstMessage()}
    <span class="text-sm text-danger">{language.hypaV3Modal.emptySelectedFirstMessageLabel}</span>
  {/if}
</div>
