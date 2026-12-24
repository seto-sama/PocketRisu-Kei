<script lang="ts">
  import { language } from 'src/lang'
  import { getFileSrc, saveAsset } from 'src/ts/globalApi.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  import { selectSingleImageFile } from 'src/ts/util'
  import Button from '../../../UI/components/Button.svelte'
  import { ImageIcon, XIcon } from '@lucide/svelte'

  interface Props {
    read?: () => string
    write?: (path: string) => void
  }
  let { read = () => DBState.db.customBackground, write = path => (DBState.db.customBackground = path) }: Props =
    $props()
  const background = $derived(read())
  const hasBg = $derived(!!background && background !== '-')

  async function pick() {
    const d = await selectSingleImageFile()
    if (!d) return
    write(await saveAsset(d.data))
  }
</script>

<div class="shrink-0 flex items-center gap-2">
  {#if background.startsWith('assets/')}
    {#await getFileSrc(background) then src}
      <img {src} alt="" class="h-8 w-12 rounded object-cover border border-darkborderc" />
    {/await}
  {/if}
  <Button variant="outline" size="sm" onclick={pick} data-file-picker>
    <ImageIcon />
    {hasBg ? language.edit : language.select}
  </Button>
  {#if hasBg}
    <Button variant="destructive" size="icon-sm" onclick={() => write('')} aria-label={language.remove}>
      <XIcon />
    </Button>
  {/if}
</div>
