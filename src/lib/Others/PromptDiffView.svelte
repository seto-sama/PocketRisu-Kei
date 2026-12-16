<script lang="ts">
    import { language } from 'src/lang'
    import type { CardDiff, CardDiffResult, DiffPart, ModifiedLine } from 'src/ts/gui/promptDiff'
    import { visibleDiffLines } from 'src/ts/gui/textDiff'
    import type { PromptDiffPrefs } from 'src/ts/storage/database.svelte'
    import Badge from '../UI/components/Badge.svelte'

    let { result, prefs }: { result: CardDiffResult; prefs: PromptDiffPrefs } = $props()
    const split = $derived(prefs.viewStyle === 'split')
    const grouped = $derived(!split && prefs.diffStyle === 'line' && prefs.isGrouped)
    const visibleCards = $derived(prefs.showOnlyChanges ? result.parts.filter(card => card.k !== 'same') : result.parts)
    const flatParts = $derived(result.parts.flatMap(card => card.parts))
    const labels = language.promptDiff
    const status = { modify: labels.modified, add: labels.added, remove: labels.removed, same: labels.unchanged }
    const variants = { modify: 'info', add: 'success', remove: 'destructive', same: 'secondary' } as const
    const lineClasses = {
        same: 'text-maintext',
        add: 'pl-2 border-l-4 border-success bg-success/10 text-success rounded-sm',
        remove: 'pl-2 border-l-4 border-danger bg-danger/10 text-danger rounded-sm',
        modify: 'pl-2 border-l-4 border-accent bg-accent/10 rounded-sm',
    }
    const sides = ['left', 'right'] as const
    type Side = (typeof sides)[number]
    type Range = { from: number; to: number }
    type Row = DiffPart | { k: 'group'; lines: ModifiedLine[] } | { k: 'divider'; range: Range; label: string }

    let expanded = $state<Record<string, Range[]>>({})
    $effect.pre(() => {
        void result
        void prefs.showOnlyChanges
        void prefs.contextRadius
        expanded = {}
    })

    function rowsFor(parts: DiffPart[], scope: string): Row[] {
        if (!prefs.showOnlyChanges && !grouped) return parts
        const keep = prefs.showOnlyChanges
            ? visibleDiffLines(
                  parts.map(part => part.k !== 'same'),
                  true,
                  prefs.contextRadius,
                  expanded[scope],
              )
            : null
        const rows: Row[] = []
        function divider(from: number, to: number, template: string, boundary = '') {
            const label = from > to ? boundary : template.replaceAll('{count}', String(to - from + 1))
            rows.push({ k: 'divider', range: { from, to }, label })
        }

        let last = -1
        for (let i = 0; i < parts.length; i++) {
            if (keep && !keep[i]) continue
            if (keep && last === -1) divider(0, i - 1, labels.linesAboveHidden, labels.startOfPrompt)
            else if (keep && i > last + 1) divider(last + 1, i - 1, labels.linesSkipped)
            const part = parts[i]
            const prev = rows.at(-1)
            if (grouped && part.k === 'modify' && prev?.k === 'group') prev.lines.push(part)
            else if (grouped && part.k === 'modify' && prev?.k === 'modify') {
                rows[rows.length - 1] = { k: 'group', lines: [prev, part] }
            } else rows.push(part)
            last = i
        }
        if (keep && last >= 0) divider(last + 1, parts.length - 1, labels.linesBelowHidden, labels.endOfPrompt)
        return rows
    }
</script>

{#snippet tag(part: DiffPart)}
    {#if part.role !== 'body'}
        <span
            class="ml-2 shrink-0 text-[10px] px-1.5 py-0.5 rounded-sm border border-darkborderc text-subtext bg-darkbg"
        >
            {part.role === 'name' ? labels.name : labels.type}
        </span>
    {/if}
{/snippet}

{#snippet modifiedText(part: ModifiedLine, side?: Side)}
    {#if side && part[side] === ''}
        <span class="text-subtext/60 italic">{labels.emptyLine}</span>
    {:else if part.tokens}
        {#each part.tokens as token}
            {#if token.added}
                {#if side !== 'left'}<span class="text-success bg-success/15 rounded-sm px-0.5">
                        {token.value}
                    </span>{/if}
            {:else if token.removed}
                {#if side !== 'right'}<span class="text-danger bg-danger/15 rounded-sm px-0.5">{token.value}</span>{/if}
            {:else}
                <span class="text-maintext">{token.value}</span>
            {/if}
        {/each}
    {:else if side}
        <span class={side === 'left' ? 'bg-danger/20 rounded-sm px-0.5' : 'bg-success/20 rounded-sm px-0.5'}>
            {part[side]}
        </span>
    {/if}
{/snippet}

{#snippet line(part: DiffPart, side?: Side)}
    {#if (side === 'left' && part.k === 'add') || (side === 'right' && part.k === 'remove')}
        <div
            class="diff-empty-pattern pl-2 border-l-4 rounded-sm border-darkborderc/50 text-transparent select-none"
            class:mt-5={part.role === 'name'}
            class:mb-5={part.role === 'header'}
        >
            &nbsp;
        </div>
    {:else if part.k !== 'modify'}
        <div
            class="whitespace-pre-wrap {lineClasses[part.k]}"
            class:mt-5={part.role === 'name'}
            class:mb-5={part.role === 'header'}
        >
            {#if part.role === 'body' && !part.text}<br />{:else}{part.text}{@render tag(part)}{/if}
        </div>
    {:else}
        {const kind = $derived(side === 'left' ? 'remove' : side === 'right' ? 'add' : 'modify')}
        <div
            class="whitespace-pre-wrap {lineClasses[kind]}"
            class:mt-5={part.role === 'name' && (split || side !== 'right')}
            class:mb-5={part.role === 'header' && (split || side !== 'left')}
        >
            {@render modifiedText(part, side)}{@render tag(part)}
        </div>
    {/if}
{/snippet}

{#snippet renderRows(parts: DiffPart[], scope: string)}
    {const rows = $derived(rowsFor(parts, scope))}
    {#each rows as row}
        {#if row.k === 'divider'}
            {const hidden = $derived(row.range.from <= row.range.to)}
            <div class="my-3 flex items-center gap-3 text-xs text-subtext/70" class:col-span-full={split}>
                <div class="h-px flex-1 bg-darkborderc/50"></div>
                <button
                    type="button"
                    disabled={!hidden}
                    title={hidden ? labels.expandHiddenLines : ''}
                    class="px-2 py-0.5 rounded-sm border border-darkborderc bg-darkbg shadow-md {hidden
                        ? 'risu-interactive-border risu-interactive-foreground hover:shadow-lg cursor-pointer'
                        : 'text-subtext/50 cursor-default'}"
                    onclick={() => {
                        expanded[scope] = [...(expanded[scope] ?? []), row.range]
                    }}
                >
                    {row.label}
                </button>
                <div class="h-px flex-1 bg-darkborderc/50"></div>
            </div>
        {:else if row.k === 'group'}
            {#each sides as side}
                <div class="whitespace-pre-wrap {side === 'left' ? lineClasses.remove : lineClasses.add}">
                    {#each row.lines as part, i}{#if i > 0}{'\n'}{/if}{@render modifiedText(part, side)}{@render tag(
                            part,
                        )}{/each}
                </div>
            {/each}
        {:else if split}
            <div class="contents group">
                {#each sides as side}
                    {#if scope === 'raw' && side === 'right'}<div class="w-px bg-darkborderc/50"></div>{/if}
                    <div
                        class="px-3 py-0.5 font-mono text-sm leading-5 group-hover:bg-selected/30 group-hover:outline group-hover:outline-1 group-hover:outline-lightborderc/30 {scope ===
                        'raw'
                            ? 'bg-darkbg/50'
                            : ''}"
                    >
                        {@render line(row, side)}
                    </div>
                {/each}
            </div>
        {:else if row.k === 'modify' && !row.tokens}
            {@render line(row, 'left')}
            {@render line(row, 'right')}
        {:else}
            {@render line(row)}
        {/if}
    {/each}
{/snippet}

{#snippet cardMeta(part: DiffPart, side?: Side)}
    {#if part.k !== 'modify'}
        <div class="whitespace-pre-wrap" class:text-success={part.k === 'add'} class:text-danger={part.k === 'remove'}>
            {part.text}
        </div>
    {:else if side || part.tokens}
        <div class="whitespace-pre-wrap" class:text-danger={side === 'left'} class:text-success={side === 'right'}>
            {@render modifiedText(part, side)}
        </div>
    {:else}
        <div class="whitespace-pre-wrap text-danger">{@render modifiedText(part, 'left')}</div>
        <div class="whitespace-pre-wrap text-success">{@render modifiedText(part, 'right')}</div>
    {/if}
{/snippet}

{#snippet heading(card: CardDiff, side?: Side)}
    {const c = $derived(card.counts)}
    {#if (side === 'left' && card.k === 'add') || (side === 'right' && card.k === 'remove')}
        <div
            class="h-[70px] rounded-lg border border-dashed border-darkborderc/50 bg-darkbg/50 flex items-center justify-center"
        >
            <span class="text-subtext/60 italic text-xs select-none">-</span>
        </div>
    {:else}
        <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 flex-col gap-0.5">
                <div class="min-w-0 text-base">{@render cardMeta(card.parts[0], side)}</div>
                <div class="min-w-0 text-xs text-subtext">{@render cardMeta(card.parts[1], side)}</div>
            </div>
            <div class="flex flex-col items-end gap-1 shrink-0">
                <Badge variant={variants[card.k]} size="sm">{status[card.k]}</Badge>
                <div class="flex items-center gap-3 text-[11px] text-subtext">
                    <span>
                        {labels.changeCount.replaceAll(
                            '{count}',
                            String(c.modifiedCount + c.addedCount + c.removedCount),
                        )}
                    </span>
                    <span class="tabular-nums">~{c.modifiedCount} / +{c.addedCount} / -{c.removedCount}</span>
                </div>
            </div>
        </div>
    {/if}
{/snippet}

{#if prefs.formatStyle === 'card'}
    {const counts = $derived(result.cardCounts)}
    <div class="mb-3 flex items-center gap-2 text-xs text-subtext">
        <span>{labels.changedBlocks}:</span>
        <span class="tabular-nums">
            <span class="text-accent">~{counts.modifiedCount}</span> /
            <span class="text-success">+{counts.addedCount}</span> /
            <span class="text-danger">-{counts.removedCount}</span>
        </span>
    </div>
    <div class="grid gap-3">
        {#each visibleCards as card, idx}
            {const body = $derived(card.parts.slice(2))}
            {#if split}
                <div class="relative">
                    <div class="absolute inset-0 grid grid-cols-2 gap-x-3 pointer-events-none">
                        <div class="bg-lightbg border border-darkborderc rounded-xl"></div>
                        <div class="bg-lightbg border border-darkborderc rounded-xl"></div>
                    </div>
                    <div class="relative z-10 grid grid-cols-2 gap-x-3 p-px">
                        {#each sides as side}<div class="p-3">{@render heading(card, side)}</div>{/each}
                        <div class="h-px bg-darkborderc/50 mx-3"></div>
                        <div class="h-px bg-darkborderc/50 mx-3"></div>
                        {@render renderRows(body, `card-${idx}`)}
                    </div>
                </div>
            {:else}
                <div class="prompt-diff-hover bg-lightbg border border-darkborderc rounded-xl p-3 flex flex-col gap-2">
                    {@render heading(card)}
                    <div class="mt-2 border-t border-darkborderc pt-2 font-mono text-sm leading-5">
                        {#if !body.length}
                            <div class="text-subtext italic">{labels.noBodyContent}</div>
                        {:else}
                            {@render renderRows(body, `card-${idx}`)}
                        {/if}
                    </div>
                </div>
            {/if}
        {/each}
    </div>
{:else}
    {const counts = $derived(result.counts)}
    <div class="flex flex-wrap gap-3 text-xs text-subtext mb-3">
        <span class="inline-flex items-center gap-2">
            <span class="inline-block w-1 h-4 rounded-sm bg-accent"></span>{counts.modifiedCount}
        </span>
        <span class="inline-flex items-center gap-2">
            <span class="inline-block w-1 h-4 rounded-sm bg-success"></span>{counts.addedCount}
        </span>
        <span class="inline-flex items-center gap-2">
            <span class="inline-block w-1 h-4 rounded-sm bg-danger"></span>{counts.removedCount}
        </span>
    </div>
    {#if prefs.showOnlyChanges && !counts.modifiedCount && !counts.addedCount && !counts.removedCount}
        <div class="flex items-center justify-center py-10">
            <div class="flex items-center gap-2 px-3 py-2 rounded-lg border border-darkborderc bg-lightbg text-subtext">
                <span class="inline-block w-2 h-2 rounded-full bg-success/70"></span>
                <span class="text-sm">{labels.noChanges}</span>
            </div>
        </div>
    {:else if split}
        <div class="rounded-xl border border-darkborderc bg-lightbg overflow-hidden grid grid-cols-[1fr_auto_1fr]">
            {@render renderRows(flatParts, 'raw')}
        </div>
    {:else}
        <div class="font-mono text-sm leading-5">{@render renderRows(flatParts, 'raw')}</div>
    {/if}
{/if}

<style>
    .diff-empty-pattern {
        background-image: repeating-linear-gradient(
            135deg,
            color-mix(in srgb, var(--risu-theme-selected) 35%, transparent) 0 10px,
            color-mix(in srgb, var(--risu-theme-darkbg) 35%, transparent) 10px 20px
        );
    }
</style>
