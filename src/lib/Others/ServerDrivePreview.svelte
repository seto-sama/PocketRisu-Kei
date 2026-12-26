<script lang="ts">
  import { language } from 'src/lang'
  import { showPopupEditor } from 'src/ts/stores.svelte'
  import type { DriveEntry } from 'src/ts/storage/nodeStorage'
  import { getFileType } from '../../../shared/fileTypes.mjs'
  import Button from '../UI/components/Button.svelte'
  import Dialog from '../UI/components/Dialog.svelte'
  import EmptyState from '../UI/components/EmptyState.svelte'
  let {
    entry,
    file,
    thumbnailUrl,
    busy,
    onImport,
    onDownload,
    onClose,
  }: {
    entry: DriveEntry
    file: File | null
    thumbnailUrl: string
    busy: boolean
    onImport?: () => void
    onDownload: () => void
    onClose: () => void
  } = $props()
  const maxTextBytes = 1024 * 1024
  const kind = $derived.by(() => {
    if (!file) return thumbnailUrl ? 'image' : 'unsupported'
    const { name } = file
    if (getFileType(name) === 'image' || /\.(svg|ico)$/i.test(name)) return 'image'
    if (/\.(mp4|webm|mov|m4v)$/i.test(name)) return 'video'
    if (/\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(name)) return 'audio'
    return /\.pdf$/i.test(name) ? 'unsupported' : 'text'
  })
  let url = $state('')
  let failed = $derived(kind === 'unsupported')
  function previewFailed() {
    failed = true
  }
  $effect(() => {
    const source = file
    if (!source) {
      url = thumbnailUrl
      return
    }
    if (kind === 'unsupported') return
    if (kind !== 'text') {
      const objectUrl = URL.createObjectURL(source)
      url = objectUrl
      return () => URL.revokeObjectURL(objectUrl)
    }
    let cancelled = false
    void source
      .slice(0, maxTextBytes)
      .arrayBuffer()
      .then(buffer => {
        if (cancelled) return
        // Stream truncated previews to leave partial UTF-8 sequences undecoded.
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(buffer, {
          stream: source.size > maxTextBytes,
        })
        if (/[\x00-\x08\x0e-\x1f]/.test(decoded)) throw new Error('Binary file')
        showPopupEditor({
          value: decoded,
          title: source.name,
          description: source.size > maxTextBytes ? language.serverDrive.previewTruncated : '',
          mode: 'plain',
          submitKind: 'download',
          onSubmit: () => {
            onDownload()
            return false
          },
        })
        onClose()
      })
      .catch(() => {
        if (!cancelled) failed = true
      })
    return () => {
      cancelled = true
    }
  })
</script>

<Dialog
  open={kind !== 'text' || failed}
  onOpenChange={open => {
    if (!open) onClose()
  }}
  size="lg"
>
  {#snippet title()}<span class="break-all">{entry.name}</span>{/snippet}
  <div class="flex h-[min(60dvh,32rem)] items-center justify-center overflow-hidden">
    {#if failed}
      <EmptyState title={language.serverDrive.previewUnavailable} description="" layout="section" />
    {:else if !url}
      <p class="text-sm text-subtext" role="status">{language.loading}…</p>
    {:else if kind === 'image'}
      <img src={url} alt={entry.name} class="max-h-full max-w-full object-contain" onerror={previewFailed} />
    {:else if kind === 'video'}
      <video src={url} controls playsinline class="max-h-full max-w-full" onerror={previewFailed}></video>
    {:else if kind === 'audio'}
      <audio src={url} controls class="w-full" onerror={previewFailed}></audio>
    {/if}
  </div>
  {#snippet footer()}
    <Button size="sm" variant="outline" onclick={onClose}>{language.close}</Button>
    {#if onImport}
      <Button size="sm" disabled={busy} onclick={onImport}>{language.serverDrive.import}</Button>
    {:else if failed}
      <Button size="sm" onclick={onDownload}>{language.download}</Button>
    {/if}
  {/snippet}
</Dialog>
