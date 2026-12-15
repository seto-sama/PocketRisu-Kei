<script lang="ts">
    import { LoaderCircleIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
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
            ? `${inlayCompressionState.current} / ${inlayCompressionState.total} (${language.inlaySizeChange} ${formatInlaySizeChange(inlayCompressionState.totalSaved)})`
            : '',
    )
    const compressing = $derived(inlayCompressionState.requesting || inlayCompressionState.running)

    async function compressAll() {
        if (!(await alertConfirm(language.inlayCompressConfirm))) return
        await startInlayCompression({
            size: DBState.db.inlayImageSize,
            format: DBState.db.inlayImageFormat,
            lossy: DBState.db.inlayImageLossy,
            quality: DBState.db.inlayImageQuality,
        })
    }
</script>

<SettingLayout
    variant="row"
    title={language.inlayCompressAll}
    description={progress ? `${language.help.inlayCompressAllDesc} ${progress}` : language.help.inlayCompressAllDesc}
>
    {#snippet control()}
        <Button variant="outline" size="sm" onclick={compressAll} disabled={compressing}>
            {#if compressing}<LoaderCircleIcon class="animate-spin" size={16} />{/if}
            {compressing ? language.inlayCompressing : language.inlayCompressAction}
        </Button>
    {/snippet}
</SettingLayout>
