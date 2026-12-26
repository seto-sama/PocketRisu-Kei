<script lang="ts">
  // Proceed is disabled when the estimated backup exceeds free disk, since the server would refuse it.
  import { overlayState } from 'src/ts/stores.svelte'
  import { language } from 'src/lang'
  import Dialog from '../UI/components/Dialog.svelte'
  import Button from '../UI/components/Button.svelte'
  import Alert from '../UI/components/Alert.svelte'
  import DiskUsageWarning from '../UI/DiskUsageWarning.svelte'
  import { TriangleAlertIcon } from '@lucide/svelte'
  const data = $derived(overlayState.bootBackupPrompt)

  function decide(mode: 'skip' | 'snapshot' | 'full') {
    const d = overlayState.bootBackupPrompt
    if (!d) return
    overlayState.bootBackupPrompt = null
    d.resolve(mode)
  }
</script>

{#if data}
  <Dialog
    open={true}
    onOpenChange={v => {
      if (!v) decide('skip')
    }}
    dismissible={false}
    size="default"
    footer={footerActions}
  >
    {#snippet title()}{language.backupBootPromptTitle}{/snippet}

    <div class="flex flex-col gap-2 text-subtext text-sm leading-relaxed">
      {#if data.estimate != null}
        <div class="tabular-nums">{language.backupBootPromptEstimate(data.estimate)}</div>
      {/if}
      {#if data.free != null && data.total != null}
        <div class="tabular-nums">{language.backupBootPromptDisk(data.free, data.total)}</div>
      {/if}
    </div>

    {#if data.insufficient}
      <Alert variant="destructive" className="mt-3">
        {#snippet icon()}<TriangleAlertIcon />{/snippet}
        {language.backupServerInsufficient}
      </Alert>
    {:else}
      <DiskUsageWarning free={data.free} total={data.total} className="mt-3" />
    {/if}
  </Dialog>
{/if}

{#snippet footerActions()}
  <div class="flex justify-end gap-2 flex-wrap">
    <Button variant="outline" onclick={() => decide('skip')}>
      {language.backupBootPromptSkip}
    </Button>
    <Button variant="outline" onclick={() => decide('snapshot')}>
      {language.manualSnapshotCreate}
    </Button>
    <Button variant="primary" disabled={data?.insufficient} onclick={() => decide('full')}>
      {language.backupServerCreate}
    </Button>
  </div>
{/snippet}
