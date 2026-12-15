<script lang="ts">
    import { overlayState } from 'src/ts/stores.svelte'
    import { language } from 'src/lang'
    import { hubAdditionalHTML, type hubType } from 'src/ts/characterCards'
    import { filterMutedRealmCharacters, getRealmMutes } from 'src/ts/realmMute'
    import { getRealmPreview, REALM_PREVIEW_COUNT } from 'src/ts/realmPreview'
    import HorizontalMasonry from '../HorizontalMasonry.svelte'
    import RealmHubIcon from './RealmHubIcon.svelte'
    import ImageLoadingNotice from '../components/ImageLoadingNotice.svelte'

    let { viewMode }: { viewMode: 'list' | 'icons' } = $props()
</script>

{#snippet card(chara?: hubType)}
    {#if chara}
        <RealmHubIcon
            {chara}
            iconOnly={viewMode === 'icons'}
            onClick={() => {
                overlayState.realmInfo = chara
            }}
        />
    {:else}
        <ImageLoadingNotice
            aspectRatio={viewMode === 'icons' ? '1 / 1' : 'auto'}
            className={viewMode === 'list' ? 'min-h-36' : ''}
        />
    {/if}
{/snippet}

{#snippet cards(charas: hubType[] | null)}
    {@const items = charas ?? Array<hubType | undefined>(REALM_PREVIEW_COUNT)}
    <div aria-busy={charas === null}>
        {#if charas === null}
            <span role="status" class="sr-only">{language.loading}</span>
        {/if}
        {#if viewMode === 'icons'}
            <HorizontalMasonry itemCount={items.length} className="py-2">
                {#snippet children(index)}
                    {@render card(items[index])}
                {/snippet}
            </HorizontalMasonry>
        {:else}
            <div class="grid w-full grid-cols-1 gap-4 py-2 md:grid-cols-2">
                {#each items as chara, index (chara?.id ?? index)}
                    {@render card(chara)}
                {/each}
            </div>
        {/if}
    </div>
{/snippet}

{#await getRealmPreview()}
    {@render cards(null)}
{:then charas}
    {#if charas.length > 0}
        {@const visibleCharas = filterMutedRealmCharacters(charas, getRealmMutes()).slice(0, REALM_PREVIEW_COUNT)}
        {@html hubAdditionalHTML}
        {@render cards(visibleCharas)}
    {:else}
        <div class="text-subtext">Failed to load {language.hub}...</div>
    {/if}
{/await}
