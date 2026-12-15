<script lang="ts">
    import { BookIcon, ImageIcon, SmileIcon } from '@lucide/svelte'
    import { type hubType } from 'src/ts/characterCards'
    import { getRealmProxyUrl } from 'src/ts/network/proxy'
    import { DBState } from 'src/ts/stores.svelte'
    import { parseMultilangString } from 'src/ts/util'
    import Button from '../components/Button.svelte'
    import RealmTagList from './RealmTagList.svelte'
    import CharacterMasonryIcon from '../CharacterMasonryIcon.svelte'
    import AvatarFallback from '../AvatarFallback.svelte'
    import { language } from 'src/lang'
    import * as ContextMenu from '../components/context-menu'
    import { muteRealmCharacter, muteRealmCreator } from 'src/ts/realmMute'
    import Tooltip from '../components/Tooltip.svelte'
    import ImageLoadingNotice from '../components/ImageLoadingNotice.svelte'

    interface Props {
        onClick?: () => void
        chara: hubType
        iconOnly?: boolean
    }

    let { onClick = () => {}, chara, iconOnly = false }: Props = $props()
    const descriptions = $derived(parseMultilangString(chara.desc))
    const description = $derived(descriptions[DBState.db.language] ?? descriptions.en ?? descriptions.xx)
    const imageSrc = $derived(getRealmProxyUrl(`/resource/${chara.img}`))
    let imageState = $state<'loading' | 'ready' | 'failed'>('loading')

    $effect(() => {
        void imageSrc
        imageState = 'loading'
    })
</script>

<ContextMenu.Root>
    <ContextMenu.Trigger class="block w-full">
        {#if iconOnly}
            <CharacterMasonryIcon
                src={DBState.db.hideAllImages ? '' : imageSrc}
                name={chara.name}
                hideImage={DBState.db.hideAllImages}
                onclick={onClick}
            >
                {#snippet loading()}
                    <ImageLoadingNotice />
                {/snippet}
            </CharacterMasonryIcon>
        {:else}
            <Button
                variant="secondary"
                className="relative h-auto w-full flex-col items-start justify-start whitespace-normal p-4 text-left font-normal"
                onclick={onClick}
            >
                <div class="flex gap-2 w-full">
                    {#if DBState.db.hideAllImages || imageState === 'failed'}
                        <AvatarFallback
                            className="w-20 min-w-20 h-20 sm:h-28 sm:w-28 rounded-md"
                            iconClass="h-2/5 w-2/5"
                        />
                    {:else}
                        <div
                            class="relative w-20 min-w-20 h-20 sm:h-28 sm:w-28 shrink-0"
                            aria-busy={imageState === 'loading'}
                        >
                            <img
                                class="h-full w-full rounded-md object-top object-cover"
                                class:invisible={imageState === 'loading'}
                                alt={chara.name}
                                src={imageSrc}
                                onload={() => {
                                    imageState = 'ready'
                                }}
                                onerror={() => {
                                    imageState = 'failed'
                                }}
                            />
                            {#if imageState === 'loading'}
                                <ImageLoadingNotice className="absolute inset-0 h-full" />
                            {/if}
                        </div>
                    {/if}
                    <div class="flex flex-col grow min-w-0">
                        <span
                            class="text-maintext text-lg min-w-0 max-w-full text-ellipsis whitespace-nowrap overflow-hidden text-start"
                        >
                            {chara.name}
                        </span>
                        <span
                            class="text-subtext text-xs min-w-0 max-w-full text-ellipsis wrap-break-word max-h-8 whitespace-nowrap overflow-hidden text-start"
                        >
                            {description}
                        </span>
                        <RealmTagList tags={chara.tags} limit={4} className="mt-1" />
                        <div class="grow"></div>
                        <div class="flex flex-wrap w-full flex-row-reverse gap-1">
                            {#if chara.hasEmotion}
                                <Tooltip size="compact">
                                    {#snippet trigger(props)}
                                        <span {...props} class="inline-flex text-subtext"><SmileIcon /></span>
                                    {/snippet}
                                    {language.realmHasEmotion}
                                </Tooltip>
                            {/if}
                            {#if chara.hasAsset}
                                <Tooltip size="compact">
                                    {#snippet trigger(props)}
                                        <span {...props} class="inline-flex text-subtext"><ImageIcon /></span>
                                    {/snippet}
                                    {language.realmHasAsset}
                                </Tooltip>
                            {/if}
                            {#if chara.hasLore}
                                <Tooltip size="compact">
                                    {#snippet trigger(props)}
                                        <span {...props} class="inline-flex text-subtext"><BookIcon /></span>
                                    {/snippet}
                                    {language.realmHasLore}
                                </Tooltip>
                            {/if}
                        </div>
                    </div>
                </div>
            </Button>
        {/if}
    </ContextMenu.Trigger>
    <ContextMenu.Content class="min-w-40">
        <ContextMenu.Item onSelect={() => muteRealmCharacter(chara)}>
            {language.realmMuteCharacter}
        </ContextMenu.Item>
        <ContextMenu.Item disabled={!chara.creator?.trim()} onSelect={() => muteRealmCreator(chara)}>
            {language.realmMuteCreator}
        </ContextMenu.Item>
    </ContextMenu.Content>
</ContextMenu.Root>
