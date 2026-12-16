<script lang="ts">
    import { untrack } from 'svelte'
    import type { NAIImageCoreSettings } from 'src/ts/imageGeneration/presets'
    import NovelAIImageCoreSettings from './NovelAIImageCoreSettings.svelte'

    let { settings: initial }: { settings: NAIImageCoreSettings } = $props()
    const settings = $state(structuredClone(untrack(() => initial)))
</script>

<NovelAIImageCoreSettings {settings} />
<output data-testid="settings">{JSON.stringify(settings)}</output>
