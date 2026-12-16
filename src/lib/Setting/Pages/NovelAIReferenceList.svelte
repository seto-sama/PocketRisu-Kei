<script lang="ts">
    import { onMount, type Snippet } from 'svelte'
    import { SvelteMap, SvelteSet } from 'svelte/reactivity'
    import { ImageIcon, ShirtIcon, TrashIcon, UserRoundIcon, XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { getCharImage } from 'src/ts/characters'
    import { getCurrentCharacter } from 'src/ts/storage/database.svelte'
    import { DBState } from 'src/ts/stores.svelte'
    import { saveAsset } from 'src/ts/globalApi.svelte'
    import { alertError } from 'src/ts/alert.svelte'
    import { selectSingleFile, selectSingleImportFile } from 'src/ts/util'
    import { createEntityId } from 'src/ts/id'
    import {
        MAX_NAI_REFERENCES,
        getNAIPreferSameOutfit,
        getNAIPreciseReferenceVersion,
        getNAIReferenceStrength,
        getNAIReferenceStrengthMax,
        getNAIReferenceType,
        getNAIVibeEncoding,
        getNAIVibeEncodings,
        usesNAICharacterImage,
        type NAIReferenceType,
        type NAIPreciseReference,
        type NAIVibeData,
        type NAIVibeReference,
    } from 'src/ts/imageGeneration/novelaiReference'
    import SettingRow from 'src/lib/Setting/Wrappers/SettingRow.svelte'
    import Button from 'src/lib/UI/components/Button.svelte'
    import ImageOverlayButton from 'src/lib/UI/components/ImageOverlayButton.svelte'
    import IconButton from 'src/lib/UI/components/IconButton.svelte'
    import DisclosureList from 'src/lib/UI/components/DisclosureList.svelte'
    import Select from 'src/lib/UI/components/Select.svelte'
    import SelectOption from 'src/lib/UI/components/SelectOption.svelte'
    import Slider from 'src/lib/UI/components/Slider.svelte'

    type ReferencePreview = string | Promise<string | null>

    interface Props {
        kind: 'precise' | 'vibe'
        generationModel: string
        preciseReferences: NAIPreciseReference[]
        vibeReferences: NAIVibeReference[]
    }

    let { kind, generationModel, preciseReferences = $bindable(), vibeReferences = $bindable() }: Props = $props()

    const preciseVersion = $derived(getNAIPreciseReferenceVersion(generationModel))
    const supportsOutfitReference = $derived(preciseVersion === 5)
    const references = $derived(kind === 'precise' ? preciseReferences : vibeReferences)
    const canRemoveReference = $derived(references.length > 1)
    const openedRows = new SvelteSet<string>()
    const previewAspectRatios = new SvelteMap<string, number>()

    function addReference() {
        if (references.length >= MAX_NAI_REFERENCES) return
        const id = createEntityId()
        if (kind === 'precise') {
            preciseReferences.push({ id, type: 'character', strength: 1, fidelity: 1 })
        } else {
            vibeReferences.push({ id, strength: 0.7 })
        }
        openedRows.add(id)
    }

    onMount(() => {
        if (references.length === 0) addReference()
    })

    function removeReference(reference: NAIPreciseReference | NAIVibeReference) {
        if (!canRemoveReference) return
        openedRows.delete(reference.id)
        if (kind === 'precise') {
            preciseReferences = preciseReferences.filter(item => item.id !== reference.id)
        } else {
            vibeReferences = vibeReferences.filter(item => item.id !== reference.id)
        }
    }

    function toggleRow(referenceId: string) {
        if (openedRows.has(referenceId)) openedRows.delete(referenceId)
        else openedRows.add(referenceId)
    }

    async function uploadPreciseImage(reference: NAIPreciseReference) {
        const image = await selectSingleFile(['jpg', 'jpeg', 'png', 'webp'])
        if (!image) return
        reference.image = await saveAsset(image.data, '', image.name)
        reference.useCharacterImage = false
    }

    function clearPreciseImage(reference: NAIPreciseReference) {
        reference.image = undefined
        reference.useCharacterImage = false
    }

    function informationOptions(reference: NAIVibeReference) {
        return [
            ...new Set(
                getNAIVibeEncodings(reference, generationModel)
                    .map(encoding => Number(encoding.params?.information_extracted))
                    .filter(Number.isFinite),
            ),
        ]
    }

    function selectedInformation(reference: NAIVibeReference) {
        const information = Number(getNAIVibeEncoding(reference, generationModel)?.params?.information_extracted)
        return Number.isFinite(information) ? information : undefined
    }

    async function uploadVibeFile(reference: NAIVibeReference) {
        const file = await selectSingleImportFile()
        if (!file) return

        try {
            const vibeData = JSON.parse(new TextDecoder().decode(file.data)) as NAIVibeData
            if (
                vibeData.version !== 1 ||
                vibeData.identifier !== 'novelai-vibe-transfer' ||
                !vibeData.encodings ||
                typeof vibeData.encodings !== 'object' ||
                Array.isArray(vibeData.encodings) ||
                !Object.values(vibeData.encodings).some(
                    modelEncodings =>
                        modelEncodings &&
                        typeof modelEncodings === 'object' &&
                        !Array.isArray(modelEncodings) &&
                        Object.values(modelEncodings).some(
                            encoding => encoding && typeof encoding.encoding === 'string',
                        ),
                )
            ) {
                alertError(language.imageSettings.invalidVibeFile)
                return
            }

            reference.data = vibeData
            reference.informationExtracted = selectedInformation(reference)
        } catch (error) {
            alertError(language.imageSettings.vibeParseError(error))
        }
    }

    function clearVibeData(reference: NAIVibeReference) {
        reference.data = undefined
        reference.informationExtracted = undefined
    }

    function referenceType(reference: NAIPreciseReference): NAIReferenceType {
        return getNAIReferenceType(reference.type, supportsOutfitReference)
    }

    function getReferencePreview(reference: NAIPreciseReference | NAIVibeReference): ReferencePreview {
        if (DBState.db.hideAllImages) return ''
        if (kind === 'vibe') return (reference as NAIVibeReference).data?.thumbnail ?? ''
        const precise = reference as NAIPreciseReference
        const asset = usesNAICharacterImage(precise) ? getCurrentCharacter()?.image : precise.image
        return asset ? getCharImage(asset, 'plain').catch(() => '') : ''
    }

    function preciseReferenceSummary(reference: NAIPreciseReference) {
        const type = referenceType(reference)
        const typeLabel =
            type === 'style'
                ? language.imageSettings.referenceStyle
                : type === 'character&style'
                  ? language.imageSettings.referenceCharacterAndStyle
                  : type === 'outfit'
                    ? language.imageSettings.referenceOutfit
                    : language.imageSettings.referenceCharacter
        const imageLabel = usesNAICharacterImage(reference)
            ? language.imageSettings.characterDefaultImage
            : reference.image
              ? language.imageSettings.customReferenceImage
              : language.imageSettings.unconfiguredReference
        return `${typeLabel} · ${imageLabel}`
    }

    function vibeReferenceSummary(reference: NAIVibeReference) {
        return reference.data?.name || reference.data?.type || language.imageSettings.noVibeFile
    }
</script>

{#snippet previewImage(preview: ReferencePreview, thumbnail = false)}
    <span
        class="relative grid aspect-square shrink-0 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md bg-button text-subtext {thumbnail
            ? 'mr-2 size-7 border border-darkborderc'
            : 'w-full'}"
    >
        {#await preview}
            <span class="size-full animate-pulse bg-selected"></span>
        {:then image}
            {#if image}
                {#if thumbnail}
                    <img src={image} alt="" class="size-full object-cover object-top" loading="lazy" />
                {:else}
                    {@const ratio = previewAspectRatios.get(image)}
                    {#if ratio && ratio !== 1}
                        <img
                            src={image}
                            alt=""
                            aria-hidden="true"
                            class="pointer-events-none absolute inset-0 size-full scale-110 object-fill blur-md"
                        />
                    {/if}
                    <img
                        src={image}
                        alt={language.imageSettings.imagePreview}
                        class="relative max-h-full max-w-full bg-button object-contain {ratio
                            ? ratio < 1
                                ? 'h-full w-auto'
                                : 'h-auto w-full'
                            : 'size-full'}"
                        onload={event => {
                            const img = event.currentTarget as HTMLImageElement
                            if (img.naturalWidth && img.naturalHeight) {
                                previewAspectRatios.set(image, img.naturalWidth / img.naturalHeight)
                            }
                        }}
                    />
                {/if}
            {:else}
                <ImageIcon class={thumbnail ? 'size-4' : 'size-10'} aria-hidden="true" />
            {/if}
        {/await}
    </span>
{/snippet}

{#snippet imageColumn(preview: ReferencePreview, onSelect: () => void, onClear?: () => void, actions?: Snippet)}
    <div class="relative min-w-0 max-w-56 grow-[100] basis-0 md:w-44 md:max-w-none md:flex-none">
        <button
            type="button"
            class="block w-full overflow-hidden rounded-md border border-darkborderc bg-button shadow-lg transition-colors hover:border-lightborderc"
            aria-label={language.select}
            onclick={onSelect}
            data-file-picker
        >
            {@render previewImage(preview)}
        </button>
        {#if onClear}
            <div class="absolute right-1.5 top-1.5 z-10">
                <ImageOverlayButton label={language.imageSettings.clearReferenceImage} icon={XIcon} onclick={onClear} />
            </div>
        {/if}
        {#if actions}
            <div class="absolute bottom-1.5 left-1.5 z-10 flex gap-1">{@render actions()}</div>
        {/if}
    </div>
{/snippet}

{#snippet preciseImageActions(reference: NAIPreciseReference)}
    {@const type = referenceType(reference)}
    {@const characterDefault = usesNAICharacterImage(reference)}
    <ImageOverlayButton
        label={language.imageSettings.useCharacterImage}
        icon={UserRoundIcon}
        iconSize={14}
        pressed={characterDefault}
        onclick={() => (reference.useCharacterImage = !characterDefault)}
    />
    {#if supportsOutfitReference && (type === 'character' || type === 'character&style')}
        {@const sameOutfit = getNAIPreferSameOutfit(type, reference.preferSameOutfit)}
        <ImageOverlayButton
            label={language.imageSettings.preferSameOutfit}
            icon={ShirtIcon}
            iconSize={14}
            pressed={sameOutfit}
            onclick={() => (reference.preferSameOutfit = !sameOutfit)}
        />
    {/if}
{/snippet}

{#snippet referenceField(title: string, helpKey: keyof typeof language.help, field: Snippet)}
    <SettingRow {title} description={language.help[helpKey]} {helpKey} compact>
        {#snippet control()}
            <div class="w-(--risu-control-width)">
                {@render field()}
            </div>
        {/snippet}
    </SettingRow>
{/snippet}

{#snippet preciseFields(reference: NAIPreciseReference)}
    {#snippet typeControl()}
        <Select
            className="w-full text-sm"
            size="sm"
            value={referenceType(reference)}
            onchange={event =>
                (reference.type = getNAIReferenceType(event.currentTarget.value, supportsOutfitReference))}
        >
            <SelectOption value="character&style">{language.imageSettings.referenceCharacterAndStyle}</SelectOption>
            <SelectOption value="character">{language.imageSettings.referenceCharacter}</SelectOption>
            <SelectOption value="style">{language.imageSettings.referenceStyle}</SelectOption>
            {#if supportsOutfitReference}
                <SelectOption value="outfit">{language.imageSettings.referenceOutfit}</SelectOption>
            {/if}
        </Select>
    {/snippet}
    {@render referenceField(language.imageSettings.referenceType, 'naiReferenceType', typeControl)}

    {#snippet strengthControl()}
        <Slider
            min={preciseVersion === 5 ? -5 : 0}
            max={getNAIReferenceStrengthMax(preciseVersion)}
            step={0.05}
            fixed={2}
            inputWidth="w-16"
            bind:value={
                () => getNAIReferenceStrength(preciseVersion, reference.strength), value => (reference.strength = value)
            }
        />
    {/snippet}
    {@render referenceField(language.imageSettings.preciseReferenceStrength, 'naiReferenceStrength', strengthControl)}

    {#if preciseVersion === 4.5}
        {#snippet fidelityControl()}
            <Slider min={0} max={1} step={0.05} fixed={2} inputWidth="w-16" bind:value={reference.fidelity} />
        {/snippet}
        {@render referenceField(language.imageSettings.referenceFidelity, 'naiReferenceFidelity', fidelityControl)}
    {/if}
{/snippet}

{#snippet vibeFields(reference: NAIVibeReference)}
    {#if reference.data && !getNAIVibeEncoding(reference, generationModel)}
        <p class="pb-3 text-xs text-danger">{language.imageSettings.vibeEncodingMissing}</p>
    {:else if reference.data}
        {@const informationValues = informationOptions(reference)}
        {#if informationValues.length > 1}
            {#snippet informationControl()}
                <Select
                    className="w-full text-sm"
                    size="sm"
                    value={String(selectedInformation(reference) ?? '')}
                    onchange={event => (reference.informationExtracted = Number(event.currentTarget.value))}
                >
                    {#each informationValues as information}
                        <SelectOption value={String(information)}>{information}</SelectOption>
                    {/each}
                </Select>
            {/snippet}
            {@render referenceField(
                language.imageSettings.informationExtracted,
                'naiInfoExtracted',
                informationControl,
            )}
        {/if}
    {/if}

    {#snippet strengthControl()}
        <Slider min={0} max={1} step={0.1} fixed={2} bind:value={reference.strength} />
    {/snippet}
    {@render referenceField(language.imageSettings.referenceStrength, 'naiRefStrength', strengthControl)}
{/snippet}

<div class="w-full">
    <DisclosureList>
        {#each references as reference, index (reference.id)}
            {@const preview = getReferencePreview(reference)}
            {@const summary =
                kind === 'precise'
                    ? preciseReferenceSummary(reference as NAIPreciseReference)
                    : vibeReferenceSummary(reference as NAIVibeReference)}
            <DisclosureList
                variant="item"
                open={openedRows.has(reference.id)}
                onToggle={() => toggleRow(reference.id)}
                isLast={index === references.length - 1}
                dividerTone="muted"
            >
                {#snippet header()}
                    {@render previewImage(preview, true)}
                    <span class="truncate">{summary}</span>
                {/snippet}
                {#snippet actions()}
                    <IconButton
                        tone="destructive"
                        data-disclosure-action="delete"
                        aria-label={language.remove}
                        disabled={!canRemoveReference}
                        onclick={() => removeReference(reference)}
                    >
                        <TrashIcon />
                    </IconButton>
                {/snippet}
                <div class="flex items-start gap-3 md:gap-5">
                    {#if kind === 'precise'}
                        {@const precise = reference as NAIPreciseReference}
                        {#snippet imageActions()}{@render preciseImageActions(precise)}{/snippet}
                        {@render imageColumn(
                            preview,
                            () => uploadPreciseImage(precise),
                            precise.image || usesNAICharacterImage(precise)
                                ? () => clearPreciseImage(precise)
                                : undefined,
                            imageActions,
                        )}
                    {:else}
                        {@const vibe = reference as NAIVibeReference}
                        {@render imageColumn(
                            preview,
                            () => uploadVibeFile(vibe),
                            vibe.data ? () => clearVibeData(vibe) : undefined,
                        )}
                    {/if}
                    <div
                        class="w-(--risu-control-width) shrink-0 grow self-stretch md:w-auto md:min-w-0 md:shrink [&>*:first-child]:border-t-0 [&>*:first-child]:pt-0"
                    >
                        {#if kind === 'precise'}
                            {@render preciseFields(reference as NAIPreciseReference)}
                        {:else}
                            {@render vibeFields(reference as NAIVibeReference)}
                        {/if}
                    </div>
                </div>
            </DisclosureList>
        {/each}
    </DisclosureList>

    <div class="mt-2 flex items-center justify-end gap-2">
        <span class="text-xs text-subtext">
            {language.imageSettings.referenceCount(references.length, MAX_NAI_REFERENCES)}
        </span>
        <Button variant="outline" size="sm" onclick={addReference} disabled={references.length >= MAX_NAI_REFERENCES}>
            {language.imageSettings.addReference}
        </Button>
    </div>
</div>
