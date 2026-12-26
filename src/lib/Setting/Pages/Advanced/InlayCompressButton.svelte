<script lang="ts">
  import { LoaderCircleIcon } from '@lucide/svelte'
  import { inlayImageSettings } from 'src/ts/media/inlayImageSettings'
  import { language } from 'src/lang'
  import Button from 'src/lib/UI/components/Button.svelte'
  import { alertConfirm } from 'src/ts/alert.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  import {
    formatInlaySizeChange,
    inlayCompressionState,
    startInlayCompression,
  } from 'src/ts/media/inlayCompression.svelte'
  const progress = $derived(
    inlayCompressionState.running
      ? `${inlayCompressionState.current} / ${inlayCompressionState.total} (${formatInlaySizeChange(inlayCompressionState.totalSaved)})`
      : '',
  )
  const compressing = $derived(inlayCompressionState.requesting || inlayCompressionState.running)

  async function compressAll() {
    if (!(await alertConfirm(language.inlayCompressConfirm))) return
    await startInlayCompression(inlayImageSettings(DBState.db))
  }
</script>

<Button variant="outline" size="sm" onclick={compressAll} disabled={compressing}>
  {#if compressing}<LoaderCircleIcon class="animate-spin" size={16} />{/if}
  {compressing ? progress || language.inlayCompressing : language.inlayCompressAction}
</Button>
