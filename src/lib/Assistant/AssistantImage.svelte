<script lang="ts">
  import { language } from 'src/lang'
  import { getInlayAssetUrl } from 'src/ts/process/files/inlays'
  import { getFirstInlayId } from 'src/ts/util/inlayTokens'
  import { canGenerate, generateImage, rejectImage, type ImageRequest } from 'src/ts/assistant/assistantClient.svelte'
  import Button from '../UI/components/Button.svelte'

  let { image, characterId, allow }: { image: ImageRequest; characterId?: string; allow: () => Promise<boolean> } =
    $props()

  async function generate() {
    if (await allow()) await generateImage(image, characterId)
  }
  const inlayId = $derived(image.reference ? getFirstInlayId(image.reference) : undefined)
</script>

<div class="mt-2 overflow-hidden rounded-md border border-darkborderc bg-darkbg/60 text-xs">
  <div class="border-b border-darkborderc px-2 py-1.5 font-medium">
    {language.assistant.imagePrompt}{image.orientation ? ` · ${image.orientation}` : ''}
  </div>
  <div class="flex flex-col gap-1 px-2 py-1.5">
    {#if image.style}<p class="text-subtext">{language.imageStylePreset} · {image.style.name}</p>{/if}
    {#if image.references}
      <p class="text-subtext">
        {language.imageReferencePreset} · {image.references.map(preset => preset.name).join(', ')}
      </p>
    {/if}
    <p class="whitespace-pre-wrap break-words">{image.prompt}</p>
    {#if image.negative}<p class="whitespace-pre-wrap break-words text-subtext">− {image.negative}</p>{/if}
  </div>
  {#if inlayId}
    <img class="mx-auto max-h-72 border-t border-darkborderc" src={getInlayAssetUrl(inlayId)} alt={image.prompt} />
  {/if}
  {#if image.error}<p class="border-t border-darkborderc px-2 py-1 text-danger">{image.error}</p>{/if}
  <div class="flex flex-wrap items-center justify-end gap-2 border-t border-darkborderc px-2 py-1.5">
    {#if canGenerate(image)}
      <Button size="xs" variant="ghost" onclick={() => rejectImage(image)}>{language.cancel}</Button>
      <Button size="xs" variant="primary" onclick={generate}>
        {language.assistant.generate}
      </Button>
    {:else if image.status === 'generating'}
      <span class="mr-auto text-subtext">{language.assistant.generating}</span>
    {:else if image.status === 'done'}
      <span class="mr-auto text-subtext">{language.assistant.addedToChat}</span>
    {:else}
      <span class="mr-auto text-subtext">{language.assistant.rejected}</span>
    {/if}
  </div>
</div>
