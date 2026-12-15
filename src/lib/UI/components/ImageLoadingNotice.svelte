<script lang="ts">
    import { LoaderCircleIcon } from '@lucide/svelte'
    import { language } from 'src/lang'

    let {
        aspectRatio = '1 / 1',
        className = '',
    }: {
        aspectRatio?: string
        className?: string
    } = $props()
</script>

<span
    class="x-risu-risu-image-notice {className}"
    style:width="100%"
    style:aspect-ratio={aspectRatio}
    role="status"
    aria-label={language.loading}
>
    <LoaderCircleIcon class="size-8 animate-spin motion-reduce:animate-none" aria-hidden="true" />
</span>
