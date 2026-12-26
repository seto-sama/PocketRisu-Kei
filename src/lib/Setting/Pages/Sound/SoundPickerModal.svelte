<script lang="ts">
  import { language } from 'src/lang'
  import Dialog from '../../../UI/components/Dialog.svelte'
  import Button from '../../../UI/components/Button.svelte'
  import { bundledSoundIds, playSoundPreview } from 'src/ts/notificationSound'
  import { saveAsset } from 'src/ts/globalApi.svelte'
  import { selectSingleFile } from 'src/ts/util'
  import { DBState } from 'src/ts/stores.svelte'
  import { createEntityId } from 'src/ts/id'
  import { PlayIcon, UploadIcon, CheckIcon, Trash2Icon } from '@lucide/svelte'

  interface Props {
    open?: boolean
    value?: string
    volume?: number
  }
  let { open = $bindable(false), value = $bindable(''), volume = 100 }: Props = $props()

  function presetLabel(id: string) {
    if (id === 'silent') return language.soundSilent
    if (id === 'default') return language.soundDefault
    return id
  }

  function select(v: string) {
    value = v
    playSoundPreview(v, volume)
  }

  async function uploadSound() {
    const f = await selectSingleFile(['mp3', 'wav', 'ogg', 'm4a'])
    if (!f) return
    // saveAsset content-hashes paths, so identical uploads reuse the existing entry.
    const path = await saveAsset(f.data, '', f.name)
    if (!DBState.db.customSounds.some(s => s.path === path)) {
      DBState.db.customSounds = [...DBState.db.customSounds, { id: createEntityId(), name: f.name, path }]
    }
    select(path)
  }

  function removeCustom(entry: { id: string; path: string }) {
    DBState.db.customSounds = DBState.db.customSounds.filter(s => s.id !== entry.id)
    if (value === entry.path) value = ''
  }
</script>

{#snippet soundRow(path: string, label: string, selected: boolean, onRemove?: () => void)}
  <div
    class="flex items-center gap-2 rounded-md px-3 py-2 transition-colors {selected
      ? 'bg-selected'
      : 'risu-interactive-surface'}"
  >
    {#if selected}
      <CheckIcon size={16} class="text-primary shrink-0" />
    {:else}
      <span class="w-4 shrink-0"></span>
    {/if}
    <button class="flex-1 text-left truncate" onclick={() => select(path)} title={onRemove && label}>{label}</button>
    <button
      class="shrink-0 risu-interactive-accent"
      onclick={() => playSoundPreview(path, volume)}
      aria-label={language.preview}
    >
      <PlayIcon size={18} />
    </button>
    {#if onRemove}
      <button class="shrink-0 text-subtext risu-interactive-danger" onclick={onRemove} aria-label={language.remove}>
        <Trash2Icon size={18} />
      </button>
    {/if}
  </div>
{/snippet}

<Dialog bind:open size="default">
  {#snippet title()}
    {language.selectNotificationSound}
  {/snippet}

  <div class="flex flex-col gap-1 pr-1">
    {#each bundledSoundIds as id (id)}
      {@render soundRow(id, presetLabel(id), value === id || (!value && id === 'silent'))}
    {/each}
    {#each DBState.db.customSounds as s (s.id)}
      {@render soundRow(s.path, s.name, value === s.path, () => removeCustom(s))}
    {/each}
  </div>

  {#snippet footer()}
    <Button variant="outline" size="sm" onclick={uploadSound} data-file-picker>
      <UploadIcon />
      {language.uploadSound}
    </Button>
  {/snippet}
</Dialog>
