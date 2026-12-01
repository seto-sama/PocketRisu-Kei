<script lang="ts">
    import { CopyIcon, DownloadIcon, Trash2Icon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { createSingleFlightRunner } from 'src/ts/util/singleFlight'
    import IconButton from './IconButton.svelte'

    interface Props {
        onCopy?: () => void | Promise<void>
        onDownload?: () => void | Promise<void>
        onDelete?: () => void | Promise<void>
    }

    let {
        onCopy,
        onDownload,
        onDelete,
    }: Props = $props()
    const runAction = createSingleFlightRunner('AssetViewerAction')
</script>

{#if onCopy}
    <IconButton onclick={() => runAction('copy', onCopy)} title={language.copy} className="text-maintext">
        <CopyIcon />
    </IconButton>
{/if}
{#if onDownload}
    <IconButton onclick={() => runAction('download', onDownload)} title={language.download} className="text-maintext">
        <DownloadIcon />
    </IconButton>
{/if}
{#if onDelete}
    <IconButton tone="destructive" onclick={() => runAction('delete', onDelete)} title={language.inlayGallery.inlayDelete} className="text-maintext">
        <Trash2Icon />
    </IconButton>
{/if}
