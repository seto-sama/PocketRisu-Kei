<script lang="ts">
  import { XIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import MultiLangDisplay from '../UI/components/MultiLangDisplay.svelte'
  import IconButton from '../UI/components/IconButton.svelte'
  import { chatWidthClass } from './chatLayout'

  interface Props {
    onRemove: () => void
    quote: string
  }
  let { onRemove, quote }: Props = $props()
  const standard = $derived(DBState.db.theme === '')
</script>

<div class="creator-quote-container flex w-full justify-center mt-4 max-w-100vw {standard ? 'sm:px-4' : ''}">
  <div
    class="creator-quote rounded-md p-3 text-maintext text-sm {standard
      ? `w-full bg-lightbg ${chatWidthClass(DBState.db.standardChatWidth)}`
      : 'w-5/6 max-w-80vw bg-darkbg'}"
  >
    <IconButton size="lg" className="float-right" title={language.close} onclick={onRemove}>
      <XIcon />
    </IconButton>
    <!-- Block layout lets the text flow under the floating button. -->
    <MultiLangDisplay className="block" value={quote} markdown={true} />
  </div>
</div>
