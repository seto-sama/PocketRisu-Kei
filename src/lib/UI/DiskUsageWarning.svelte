<script lang="ts">
  import { TriangleAlertIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import Alert from './components/Alert.svelte'

  interface Props {
    free: number | null | undefined
    total: number | null | undefined
    className?: string
  }
  let { free, total, className = '' }: Props = $props()
  const usedPercent = $derived(free != null && total ? ((total - free) / total) * 100 : 0)
</script>

{#if usedPercent >= 90}
  <Alert variant={usedPercent >= 95 ? 'destructive' : 'warning'} {className}>
    {#snippet icon()}<TriangleAlertIcon />{/snippet}
    {language.storageDiskUsageHighWarning(usedPercent)}
  </Alert>
{/if}
