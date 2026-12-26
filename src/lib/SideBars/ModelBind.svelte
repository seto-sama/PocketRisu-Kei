<script lang="ts">
  import { DBState } from 'src/ts/stores.svelte'
  import { getCurrentChat } from 'src/ts/storage/database.svelte'
  import { language } from 'src/lang'
  import { SettingsIcon } from '@lucide/svelte'
  import { Collapsible } from 'bits-ui'
  import ModelPresetList from '../UI/ModelPresetList.svelte'
  import Button from '../UI/components/Button.svelte'
  import { ensureModelBinding } from 'src/ts/chatBindingState'

  const currentChat = $derived(getCurrentChat())
  const auxSlots = [
    ['memory', 'axModelMemory'],
    ['translate', 'axModelTranslate'],
    ['otherAx', 'axModelOther'],
  ] as const

  $effect(() => {
    if (currentChat) ensureModelBinding(DBState.db, currentChat)
  })
</script>

<div class="text-[11px] text-subtext mt-4 px-1">{language.modelPresetBindingTitle}</div>
{#if currentChat?.modelBinding}
  <Collapsible.Root class="mt-1">
    <div data-paired class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1">
      <ModelPresetList showConfigure warnIfEmpty bind:value={currentChat.modelBinding.main} />
      <ModelPresetList showConfigure warnIfEmpty bind:value={currentChat.modelBinding.sub} />
      <Collapsible.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            size="icon"
            className="aria-expanded:bg-selected"
            title={language.seperateModelsForAxModels}
          >
            <SettingsIcon />
          </Button>
        {/snippet}
      </Collapsible.Trigger>
    </div>
    <Collapsible.Content
      class="mt-1 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-md border border-darkborderc p-2 [--risu-control-width:100%]"
    >
      {#each auxSlots as [key, label] (key)}
        <span class="px-1 text-sm text-subtext">{language[label]}</span>
        <ModelPresetList compact showConfigure blankable bind:value={currentChat.modelBinding.aux[key]} />
      {/each}
    </Collapsible.Content>
  </Collapsible.Root>
{/if}
