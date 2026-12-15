<script lang="ts">
    import { KeyRoundIcon, XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { loadLoreBookV3Prompt } from 'src/ts/process/lorebook.svelte'
    import IconButton from '../UI/components/IconButton.svelte'
    import ChoiceGroup from '../UI/components/ChoiceGroup.svelte'
    import Dialog from '../UI/components/Dialog.svelte'
    import EmptyState from '../UI/components/EmptyState.svelte'

    type ActiveLorebook = Awaited<ReturnType<typeof loadLoreBookV3Prompt>>['actives'][number]

    type ActivationFilter = 'all' | 'always' | 'matched'

    let { open = $bindable(false) }: { open?: boolean } = $props()
    let filter = $state<ActivationFilter>('all')

    const filterOptions = [
        { value: 'all', label: language.devToolPreview.activeFilterAll },
        { value: 'always', label: language.devToolPreview.activeFilterAlways },
        { value: 'matched', label: language.devToolPreview.activeFilterMatched },
    ]

    // A preview must not record keep/dont-activate-after-match state on the chat.
    const actives = loadLoreBookV3Prompt({ updateActivationState: false }).then(result => result.actives)

    function insertPosition(lore: ActiveLorebook): string {
        if (lore.pos === 'depth' || lore.pos === 'reverse_depth') return `${lore.pos} ${lore.depth}`
        return lore.pos
    }
</script>

<Dialog
    bind:open
    size="xl"
    closable={false}
    contentClass="gap-0 p-0"
    bodyClass="min-h-0 flex flex-col"
    ariaLabel={language.devToolPreview.active}
>
    <div class="flex flex-wrap items-center gap-3 px-4 py-3">
        <h2 class="shrink-0 text-lg font-semibold text-maintext">{language.devToolPreview.active}</h2>

        <span class="text-xs text-subtext">{language.promptDiff.viewMode}</span>
        <ChoiceGroup variant="pill" name="active-lorebook-filter" bind:value={filter} options={filterOptions} />

        <IconButton
            className="ml-auto"
            onclick={() => (open = false)}
            title={language.close}
            aria-label={language.close}
        >
            <XIcon size={20} />
        </IconButton>
    </div>

    <div class="min-h-80 flex-1 overflow-y-auto px-3 py-4">
        {#await actives}
            <EmptyState title={language.devToolTokens.loading} description="" size="sm" className="min-h-72" />
        {:then lorebooks}
            {@const shown =
                filter === 'all'
                    ? lorebooks
                    : lorebooks.filter(lore => lore.matches.length > 0 === (filter === 'matched'))}
            {#if shown.length === 0}
                <EmptyState title={language.devToolPreview.activeEmpty} description="" size="sm" className="min-h-72" />
            {:else}
                <div class="grid gap-3">
                    {#each shown as lore, index (index)}
                        {@const position = insertPosition(lore)}
                        <article class="flex flex-col gap-2 rounded-xl border border-darkborderc bg-lightbg p-3">
                            <div class="flex min-w-0 flex-col gap-0.5">
                                <h3 class="text-base text-maintext [overflow-wrap:anywhere]">{lore.source}</h3>
                                <div
                                    class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs text-subtext"
                                >
                                    <span>{position ? `${lore.role} · ${position}` : lore.role}</span>
                                    {#if lore.matches.length}
                                        <ul class="ml-auto grid min-w-0 justify-items-end gap-0.5 text-right">
                                            {#each lore.matches as match, matchIndex (matchIndex)}
                                                <li class="flex min-w-0 items-start gap-1.5">
                                                    <KeyRoundIcon size={12} class="mt-0.5 shrink-0 text-primary" />
                                                    <span class="min-w-0 [overflow-wrap:anywhere]">
                                                        {#if match.keyword}
                                                            <span class="font-medium text-primary">
                                                                {match.keyword}
                                                            </span>
                                                            <span> · </span>
                                                        {/if}
                                                        <span>{match.source}</span>
                                                    </span>
                                                </li>
                                            {/each}
                                        </ul>
                                    {/if}
                                </div>
                            </div>
                            <pre
                                class="mt-2 max-w-full overflow-auto whitespace-pre-wrap border-t border-darkborderc pt-2 text-sm text-maintext"><code
                                    >{lore.prompt}</code
                                ></pre>
                        </article>
                    {/each}
                </div>
            {/if}
        {:catch error}
            <div class="rounded-md border border-danger/50 bg-danger/10 p-3 text-sm text-danger">
                {error instanceof Error ? error.message : String(error)}
            </div>
        {/await}
    </div>
</Dialog>
