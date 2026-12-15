<script lang="ts">
    import { BookIcon, ExternalLinkIcon, ImageIcon, SmileIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { realmURL, type hubType, downloadRisuHub, getRealmInfo } from 'src/ts/characterCards'
    import { getRealmProxyUrl } from 'src/ts/network/proxy'

    import { DBState } from 'src/ts/stores.svelte'
    import AvatarFallback from '../AvatarFallback.svelte'
    import RealmLicense from './RealmLicense.svelte'
    import MultiLangDisplay from '../components/MultiLangDisplay.svelte'
    import Dialog from '../components/Dialog.svelte'
    import Button from '../components/Button.svelte'
    import IconButton from '../components/IconButton.svelte'
    import IconButtonGroup from '../components/IconButtonGroup.svelte'
    import RealmTagList from './RealmTagList.svelte'
    import Tooltip from '../components/Tooltip.svelte'

    interface Props {
        openedData: hubType
        onDownloaded?: () => void
    }

    let { openedData = $bindable(), onDownloaded = () => {} }: Props = $props()
    let open = $state(true)
    let downloading = $state(false)
    const realmCharacterUrl = $derived(`${realmURL}/character/${encodeURIComponent(openedData.id)}`)

    function close() {
        open = false
        openedData = null
    }
</script>

<Dialog bind:open size="lg" onRequestClose={close} bodyClass="flex min-h-0 flex-1 flex-col gap-4">
    {#snippet title()}
        <span class="flex min-w-0 flex-col gap-0.5">
            <span class="block truncate text-2xl">{openedData.name}</span>
            {#if openedData.authorname}
                <span class="truncate text-sm font-normal text-subtext">
                    {language.realmMadeBy(openedData.authorname)}
                </span>
            {/if}
        </span>
    {/snippet}

    <div class="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
        {#if openedData.original}
            <Button
                variant="link"
                size="sm"
                className="w-fit px-0"
                onclick={() => {
                    const original = openedData.original
                    close()
                    getRealmInfo(original)
                }}
            >
                {language.realmViewOriginal}
            </Button>
        {/if}
        <div class="mt-4 flex min-h-36 flex-1 items-start justify-start gap-4 overflow-hidden max-sm:flex-col">
            {#if DBState.db.hideAllImages}
                <AvatarFallback className="h-36 w-36 shrink-0 rounded-md" iconClass="h-2/5 w-2/5" />
            {:else}
                <img
                    class="h-36 w-36 shrink-0 rounded-md object-cover object-top"
                    alt={openedData.name}
                    src={getRealmProxyUrl(`/resource/${openedData.img}`)}
                />
            {/if}
            <MultiLangDisplay
                value={openedData.desc}
                markdown={true}
                className="min-h-36 min-w-0 flex-1 self-stretch overflow-hidden"
                contentClass="min-h-0 flex-1 overflow-y-auto pr-2"
            />
        </div>
        <RealmTagList tags={openedData.tags} className="mt-2" />
        <div class="mt-4 flex min-h-8 w-full items-center justify-between gap-2">
            <RealmLicense license={openedData.license} />
            <div class="ml-auto flex items-center gap-1">
                {#each [{ show: openedData.hasEmotion, Icon: SmileIcon, label: language.realmHasEmotion }, { show: openedData.hasAsset, Icon: ImageIcon, label: language.realmHasAsset }, { show: openedData.hasLore, Icon: BookIcon, label: language.realmHasLore }].filter(item => item.show) as { Icon, label }}
                    <Tooltip size="compact">
                        {#snippet trigger(props)}
                            <span
                                {...props}
                                class="inline-flex size-8 items-center justify-center text-subtext"
                                aria-label={label}
                            >
                                <Icon size={24} />
                            </span>
                        {/snippet}
                        {label}
                    </Tooltip>
                {/each}
                <Tooltip>
                    {#snippet trigger(props)}
                        <span {...props} class="whitespace-nowrap text-subtext">
                            {language.popularityLevel.replace('{}', openedData.download.toString())}
                        </span>
                    {/snippet}
                    {language.help.popularityLevelDesc}
                </Tooltip>
            </div>
        </div>
    </div>

    <div class="flex shrink-0 gap-2">
        <Button
            disabled={downloading}
            variant="primary"
            className="grow"
            onclick={async () => {
                if (downloading) return
                downloading = true
                try {
                    if (await downloadRisuHub(openedData.id, { creator: openedData.creator })) {
                        close()
                        onDownloaded()
                    }
                } finally {
                    downloading = false
                }
            }}
        >
            {downloading ? language.loading : language.download}
        </Button>
        <IconButtonGroup size="xl">
            <IconButton
                title={language.realmOpenInRealm}
                onclick={() => window.open(realmCharacterUrl, '_blank', 'noopener,noreferrer')}
            >
                <ExternalLinkIcon />
            </IconButton>
        </IconButtonGroup>
    </div>
</Dialog>
