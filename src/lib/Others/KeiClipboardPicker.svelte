<script lang="ts">
  import { language } from 'src/lang'
  import { applyKeiClipboardChoice, keiClipboardPicker } from 'src/ts/clipboard/keiClipboard.svelte'
  import type { KeiClipboardEntry } from 'src/ts/clipboard/keiClipboardTypes'
  import KeiClipboardPage from './KeiClipboardPage.svelte'
  import PaletteDialog from './PaletteDialog.svelte'

  let chosen: KeiClipboardEntry | null = null
</script>

<PaletteDialog
  bind:open={keiClipboardPicker.open}
  ariaLabel={language.keiClipboardHistory}
  onCloseAutoFocus={event => {
    event.preventDefault()
    applyKeiClipboardChoice(chosen, keiClipboardPicker.target)
    keiClipboardPicker.target = null
    chosen = null
  }}
>
  <KeiClipboardPage
    canPaste={!!keiClipboardPicker.target}
    onChoose={entry => {
      chosen = entry
      keiClipboardPicker.open = false
    }}
  />
</PaletteDialog>
