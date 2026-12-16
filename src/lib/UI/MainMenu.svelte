<script lang="ts">
    import { DBState, overlayState } from 'src/ts/stores.svelte'
    import Hub from './Realm/RealmMain.svelte'
    import { ChevronDownIcon, CompassIcon, LayoutGridIcon, ListIcon, SendIcon, UsersIcon } from '@lucide/svelte'
    import GithubIcon from './GithubIcon.svelte'
    import { getVersionString, openURL } from 'src/ts/globalApi.svelte'
    import { language } from 'src/lang'
    import RealmPreview from './Realm/RealmPreview.svelte'
    import RealmTosGate from './Realm/RealmTosGate.svelte'
    import { alertState } from 'src/ts/alert.svelte'
    import Title from './Title.svelte'
    import { updateState } from 'src/ts/update.svelte'
    import { publicStats } from 'src/ts/publicStats.svelte'
    import Button from './components/Button.svelte'
    import IconButton from './components/IconButton.svelte'
    import IconButtonGroup from './components/IconButtonGroup.svelte'
    import { readViewPreference, viewPreferenceKeys, writeViewPreference } from 'src/ts/viewPreference'

    let realmOpen = $state(!DBState.db.hideRealm)
    let realmViewMode = $state<'list' | 'icons'>(
        readViewPreference(viewPreferenceKeys.mainRealm, ['list', 'icons'], 'list'),
    )

    function setRealmViewMode(mode: 'list' | 'icons') {
        realmViewMode = mode
        writeViewPreference(viewPreferenceKeys.mainRealm, mode)
    }

    const relatedLinkIconClass =
        'h-40 w-40 md:h-44 md:w-44 origin-right -rotate-12 opacity-[0.12] transition-all duration-500 group-hover:scale-105 group-hover:opacity-[0.22]'
</script>

<div class="h-full w-full flex flex-col overflow-y-auto items-center">
    <Title />
    <h3 class="text-subtext mt-1">v{getVersionString()}</h3>
    {#if updateState.info?.hasUpdate}
        <Button
            variant="success"
            size="sm"
            className="mt-1.5 rounded-full"
            onclick={() => (updateState.popup = updateState.info)}
        >
            {language.updateAvailable.replace('{{version}}', updateState.info.latestVersion)}
        </Button>
    {/if}
    {#if !DBState.db.hidePublicStats && publicStats.current}
        <div class="mt-3 flex gap-2 flex-wrap justify-center">
            <span class="px-3 py-1 rounded-full text-xs bg-darkbg border border-selected text-subtext">
                👥 {language.statsUsersToday.replace('{{count}}', publicStats.current.dau.toLocaleString())}
                <span class="text-subtext/60">
                    ({language.statsYesterday.replace('{{count}}', publicStats.current.yesterdayDau.toLocaleString())})
                </span>
            </span>
            <span class="px-3 py-1 rounded-full text-xs bg-darkbg border border-selected text-subtext">
                📊 {language.statsVisitsToday.replace('{{count}}', publicStats.current.visits.toLocaleString())}
            </span>
        </div>
    {/if}
    <div class="w-full flex p-4 flex-col text-maintext max-w-4xl">
        <div class="mt-4 mb-4 w-full border-t border-t-selected"></div>
        <div class="flex items-center gap-2 sm:flex-nowrap">
            <button
                type="button"
                class="flex min-w-0 flex-1 basis-full items-center gap-2 rounded border border-transparent text-left text-2xl font-bold transition-colors sm:basis-auto"
                aria-expanded={realmOpen}
                aria-controls="main-realm-section"
                onclick={() => (realmOpen = !realmOpen)}
            >
                <span>{language.recentlyUploadedCharacters}</span>
                <ChevronDownIcon
                    size={20}
                    class="shrink-0 transition-transform duration-150 {realmOpen ? 'rotate-180' : ''}"
                />
            </button>
            <IconButtonGroup
                size="lg"
                className="ml-auto shrink-0 rounded-md border border-darkborderc bg-darkbg p-1 sm:ml-0"
            >
                <IconButton
                    active={realmViewMode === 'list'}
                    activeColor="primary"
                    title={language.simple}
                    aria-label={language.simple}
                    onclick={() => setRealmViewMode('list')}
                >
                    <ListIcon />
                </IconButton>
                <IconButton
                    active={realmViewMode === 'icons'}
                    activeColor="primary"
                    title={language.grid}
                    aria-label={language.grid}
                    onclick={() => setRealmViewMode('icons')}
                >
                    <LayoutGridIcon />
                </IconButton>
                <IconButton
                    title={language.getMoreCharacters}
                    aria-label={language.getMoreCharacters}
                    onclick={() => {
                        overlayState.realmOpen = true
                    }}
                >
                    <CompassIcon />
                </IconButton>
            </IconButtonGroup>
        </div>
        <div id="main-realm-section" role="region" aria-hidden={!realmOpen} inert={!realmOpen}>
            {#if realmOpen && !alertState.tosAccepted}
                <RealmTosGate />
            {:else if realmOpen}
                <RealmPreview viewMode={realmViewMode} />
            {/if}
        </div>
        <div class="mt-4 mb-4 w-full border-t border-t-selected"></div>
        <h1 class="text-2xl font-bold mb-4">
            {language.relatedLinks}
        </h1>
        <div class="grid w-full grid-cols-1 gap-4 py-2 md:grid-cols-2">
            <button
                class="group relative flex min-h-35 flex-col justify-center overflow-hidden rounded-2xl border border-lightborderc/10 bg-darkbg p-6 text-left transition-all duration-300 hover:-translate-y-1 risu-interactive-border-subtle risu-interactive-surface hover:shadow-xl hover:shadow-darkbg/50"
                onclick={() => {
                    openURL('https://github.com/PocketRisu/PocketRisu')
                }}
            >
                <div class="relative z-10 w-[68%] sm:w-[70%]">
                    <h2 class="text-2xl font-bold tracking-tight text-maintext">{language.relatedGithub}</h2>
                    <span class="mt-2 block text-base leading-relaxed text-subtext">
                        {language.relatedGithubDesc}
                    </span>
                </div>
                <div
                    aria-hidden="true"
                    class="pointer-events-none absolute -right-12 top-1/2 -translate-y-1/2 text-maintext"
                >
                    <GithubIcon class={relatedLinkIconClass} />
                </div>
            </button>
            <button
                class="group relative flex min-h-35 flex-col justify-center overflow-hidden rounded-2xl border border-lightborderc/10 bg-darkbg p-6 text-left transition-all duration-300 hover:-translate-y-1 risu-interactive-border-subtle risu-interactive-surface hover:shadow-xl hover:shadow-darkbg/50"
                onclick={() => {
                    openURL('https://github.com/seto-sama/PocketRisu-Kei/issues/new')
                }}
            >
                <div class="relative z-10 w-[68%] sm:w-[70%]">
                    <h2 class="text-2xl font-bold tracking-tight text-maintext">{language.relatedFeedbackForm}</h2>
                    <span class="mt-2 block text-base leading-relaxed text-subtext">
                        {language.relatedFeedbackFormDesc}
                    </span>
                </div>
                <div
                    aria-hidden="true"
                    class="pointer-events-none absolute -right-12 top-1/2 -translate-y-1/2 text-maintext"
                >
                    <SendIcon class={relatedLinkIconClass} strokeWidth={1} />
                </div>
            </button>
            <button
                class="group relative flex min-h-35 flex-col justify-center overflow-hidden rounded-2xl border border-lightborderc/10 bg-darkbg p-6 text-left transition-all duration-300 hover:-translate-y-1 risu-interactive-border-subtle risu-interactive-surface hover:shadow-xl hover:shadow-darkbg/50"
                onclick={() => {
                    openURL('https://discord.gg/Exy3NrqkGm')
                }}
            >
                <div class="relative z-10 w-[68%] sm:w-[70%]">
                    <h2 class="text-2xl font-bold tracking-tight text-maintext">{language.officialDiscord}</h2>
                    <span class="mt-2 block text-base leading-relaxed text-subtext">
                        {language.officialDiscordDesc}
                    </span>
                </div>
                <div
                    aria-hidden="true"
                    class="pointer-events-none absolute -right-12 top-1/2 -translate-y-1/2 text-maintext"
                >
                    <SendIcon class={relatedLinkIconClass} strokeWidth={1} />
                </div>
            </button>
            <button
                class="group relative flex min-h-35 flex-col justify-center overflow-hidden rounded-2xl border border-lightborderc/10 bg-darkbg p-6 text-left transition-all duration-300 hover:-translate-y-1 risu-interactive-border-subtle risu-interactive-surface hover:shadow-xl hover:shadow-darkbg/50"
                onclick={() => {
                    openURL('https://arca.live/b/characterai')
                }}
            >
                <div class="relative z-10 w-[68%] sm:w-[70%]">
                    <h2 class="text-2xl font-bold tracking-tight text-maintext">{language.relatedArcaLive}</h2>
                    <span class="mt-2 block text-base leading-relaxed text-subtext">
                        {language.relatedArcaLiveDesc}
                    </span>
                </div>
                <div
                    aria-hidden="true"
                    class="pointer-events-none absolute -right-12 top-1/2 -translate-y-1/2 text-maintext"
                >
                    <UsersIcon class={relatedLinkIconClass} strokeWidth={1} />
                </div>
            </button>
        </div>
    </div>
</div>

{#if overlayState.realmOpen}
    {#if alertState.tosAccepted}
        <Hub onClose={() => (overlayState.realmOpen = false)} />
    {:else}
        <RealmTosGate />
    {/if}
{/if}
