<script lang="ts">
    import { SvelteSet } from 'svelte/reactivity'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { language } from 'src/lang'
    import { removeWithUndo } from 'src/ts/listUndo'
    import type { customscript } from 'src/ts/storage/database.svelte'
    import RegexData from './RegexData.svelte'
    import Sortable from 'sortablejs'
    import { sleep, sortableOptions } from 'src/ts/util'
    import { getAnimationDuration } from 'src/ts/gui/animation'
    import { onDestroy } from 'svelte'
    import DisclosureList from '../../UI/components/DisclosureList.svelte'
    import type { IconButtonSize } from '../../UI/components/IconButton.svelte'
    import {
        groupRegexScripts,
        removeRegexScriptGroup,
        reorderRegexScriptGroups,
        syncRegexScriptGroup,
        toggleRegexScriptType,
        type RegexScriptGroup,
    } from './regexScriptGroups'
    interface Props {
        value?: customscript[]
        embedded?: boolean
        search?: string
        actionIconSize?: IconButtonSize
    }

    let { value = $bindable([]), embedded = false, search = '', actionIconSize = 'default' }: Props = $props()
    let stb: Sortable = null
    let ele: HTMLDivElement = $state()
    let sorted = $state(0)
    const openedScripts = new SvelteSet<customscript>()
    let scriptGroups = $derived(groupRegexScripts(value))
    $effect(() => {
        if (value.length === 0) openedScripts.clear()
    })
    const destroyStb = () => {
        try {
            stb?.destroy()
        } catch {}
        stb = null
    }
    const createStb = () => {
        if (!ele || stb || search.trim()) return
        stb = Sortable.create(ele, {
            onEnd: async () => {
                const idx: number[] = []
                ele.querySelectorAll('[data-risu-idx]').forEach((e, _i) => {
                    idx.push(parseInt(e.getAttribute('data-risu-idx')))
                })
                value = reorderRegexScriptGroups(scriptGroups, idx)
                destroyStb()
                sorted += 1
                await sleep(1)
                createStb()
            },
            ...sortableOptions,
            handle: '[data-disclosure-toggle]',
            animation: getAnimationDuration(150),
            chosenClass: 'risu-chosen-item',
            dragClass: 'risu-drag-item',
            ghostClass: 'risu-ghost-item',
        })
    }

    function matchesSearch(group: RegexScriptGroup) {
        const needle = search.trim().toLowerCase()
        if (!needle) return true
        const primary = group.scripts[0]
        return [primary.comment, primary.in, primary.out, ...group.scripts.map(script => script.type)].some(value =>
            String(value ?? '')
                .toLowerCase()
                .includes(needle),
        )
    }

    $effect(() => {
        const searching = search.trim().length > 0
        if (searching && stb) {
            destroyStb()
        } else if (!searching && ele && !stb) {
            createStb()
        }
    })

    $effect(() => {
        stb?.option('animation', getAnimationDuration(150))
    })

    onDestroy(destroyStb)
</script>

{#key sorted}
    <DisclosureList className={embedded ? '' : 'mt-2'} bind:element={ele}>
        {#if scriptGroups.length === 0 || !scriptGroups.some(matchesSearch)}
            {#if search.trim()}
                <EmptyState layout="section" />
            {:else}
                <EmptyState title={language.noRegexScripts} description="" layout="inline" />
            {/if}
        {/if}
        {#each scriptGroups as group}
            {const customscript = $derived(group.scripts[0])}
            {#if matchesSearch(group)}
                <RegexData
                    {embedded}
                    {actionIconSize}
                    idx={group.indexes[0]}
                    value={customscript}
                    selectedTypes={group.scripts.map(script => script.type)}
                    isOpen={openedScripts.has(customscript)}
                    onSharedChange={() => {
                        syncRegexScriptGroup(group)
                        value = [...value]
                    }}
                    onToggleType={type => {
                        value = toggleRegexScriptType(value, group, type)
                    }}
                    onOpen={() => {
                        openedScripts.add(customscript)
                    }}
                    onClose={() => {
                        openedScripts.delete(customscript)
                    }}
                    onRemove={() => {
                        void removeWithUndo(
                            [value],
                            () => {
                                openedScripts.delete(customscript)
                                value = removeRegexScriptGroup(value, group)
                            },
                            language.regexScriptDeleted,
                            language.deleteConfirm(customscript.comment),
                        )
                    }}
                />
            {/if}
        {/each}
    </DisclosureList>
{/key}
