<script lang="ts">
    import { setOverlayLayer } from 'src/ts/gui/overlayStack'
    import * as ContextMenu from './context-menu'
    import { requestStatuses, isTerminalPhase, type RequestPhase, type RequestKind } from 'src/ts/status/requestStatus'
    import { language } from 'src/lang'
    import { RotateCwIcon } from '@lucide/svelte'
    import { navigateToRequestStatusChat } from 'src/ts/status/requestStatusNavigation'
    import {
        activateRequestStatus,
        hasRequestStatusAction,
        getRequestCancellation,
    } from 'src/ts/status/requestStatusActions'

    let { id }: { id: string } = $props()

    const entry = $derived(requestStatuses.get(id))
    const rs = language.requestStatus

    const PHASE_LABEL: Record<RequestPhase, string> = {
        connecting: rs?.connecting ?? 'Connecting…',
        thinking: rs?.thinking ?? 'Thinking…',
        responding: rs?.responding ?? 'Responding…',
        retrying: rs?.retrying ?? 'Retrying…',
        stalled: rs?.stalled ?? 'Stalled…',
        done: rs?.done ?? 'Done',
        failed: rs?.failed ?? 'Failed',
        aborted: rs?.aborted ?? 'Cancelled',
    }
    const KIND_LABEL: Record<RequestKind, string> = {
        main: rs?.kindMain ?? 'Main',
        translate: rs?.kindTranslate ?? 'Translate',
        memory: rs?.kindMemory ?? 'Memory',
        sub: rs?.kindSub ?? 'Sub',
        image: rs?.kindImage ?? 'Image',
    }

    function accentClass(phase: RequestPhase): string {
        if (phase === 'done') return 'rs-accent-success'
        if (phase === 'failed') return 'rs-accent-danger'
        if (phase === 'stalled' || phase === 'aborted') return 'rs-accent-muted'
        return 'rs-accent-primary'
    }
    function phaseColor(phase: RequestPhase): string {
        if (phase === 'done') return 'text-success'
        if (phase === 'failed') return 'text-danger'
        if (phase === 'stalled' || phase === 'aborted') return 'text-subtext'
        return 'text-primary'
    }

    function fmt(n: number): string {
        if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
        return String(n)
    }
    function elapsedStr(e: NonNullable<typeof entry>): string {
        const end = isTerminalPhase(e.phase) ? (e.endedAt ?? Date.now()) : Date.now()
        return (Math.max(0, end - e.startedAt) / 1000).toFixed(1) + 's'
    }

    const right = $derived.by(() => {
        const e = entry
        if (!e) return null
        if (e.progress)
            return {
                label: rs?.step ?? 'step',
                value: `${Math.round(e.progress.value)}/${Math.round(e.progress.max)}`,
            }
        if (e.responseTokens > 0) return { label: rs?.outputTokens ?? 'out', value: fmt(e.responseTokens) }
        if (e.thinkingTokens > 0) return { label: rs?.thinkingTokensLabel ?? 'think', value: fmt(e.thinkingTokens) }
        return null
    })

    const detail = $derived.by(() => {
        const e = entry
        if (!e) return ''
        const parts: string[] = [e.label]
        if (e.responseTokens > 0 && e.thinkingTokens > 0)
            parts.push(`${rs?.thinkingTokensLabel ?? 'think'} ${fmt(e.thinkingTokens)}`)
        if (e.tokPerSec > 0) parts.push(`${Math.round(e.tokPerSec)} ${rs?.tokensPerSec ?? 'tok/s'}`)
        return parts.join(' · ')
    })

    const spinning = $derived(entry ? !isTerminalPhase(entry.phase) && entry.phase !== 'stalled' : false)
    const actionable = $derived(hasRequestStatusAction(id) || !!entry?.chatId)

    let card = $state<HTMLButtonElement>()
    setOverlayLayer(() => {
        const toaster = card?.closest('[data-sonner-toaster]')
        const layer = toaster && Number(getComputedStyle(toaster).zIndex)
        return layer ? layer + 1 : undefined
    })

    let cancelling = $state(false)
    const cancel = $derived(entry && !isTerminalPhase(entry.phase) ? getRequestCancellation(id) : undefined)

    async function cancelRequest() {
        if (!cancel || cancelling) return
        cancelling = true
        try {
            await cancel()
        } catch (error) {
            const { alertError } = await import('src/ts/alert.svelte')
            alertError(error)
        } finally {
            cancelling = false
        }
    }

    function openResponse(event: MouseEvent) {
        event.stopPropagation()
        if (activateRequestStatus(id)) return
        if (entry?.chatId) navigateToRequestStatusChat(entry.chatId, entry.characterId)
    }
</script>

{#if entry}
    <ContextMenu.Root>
        <ContextMenu.Trigger disabled={!cancel}>
            <button
                bind:this={card}
                type="button"
                class="rs-card {accentClass(entry.phase)}"
                class:rs-actionable={actionable}
                disabled={!actionable && !cancel}
                aria-label={`${PHASE_LABEL[entry.phase]} ${KIND_LABEL[entry.kind]}`}
                onclick={openResponse}
            >
                <div class="rs-body">
                    <div class="rs-row1">
                        <span
                            class="rs-dot"
                            class:rs-dot-success={entry.phase === 'done'}
                            class:rs-dot-danger={entry.phase === 'failed'}
                            class:rs-dot-muted={entry.phase === 'stalled' || entry.phase === 'aborted'}
                            class:rs-breathe={spinning}
                        ></span>

                        {#if entry.phase === 'retrying'}
                            <RotateCwIcon size={12} class="text-primary rs-spin shrink-0" />
                        {/if}

                        <span class="rs-phase {phaseColor(entry.phase)}">{PHASE_LABEL[entry.phase]}</span>
                        <span class="rs-chip">{KIND_LABEL[entry.kind]}</span>
                        <span class="rs-elapsed">{elapsedStr(entry)}</span>

                        {#if entry.retryAttempt}
                            <span class="rs-retry">#{entry.retryAttempt}</span>
                        {/if}
                        {#if right}
                            <span class="rs-right">{right.label} <b>{right.value}</b></span>
                        {/if}
                    </div>

                    {#if entry.error}
                        <div class="rs-detail rs-error truncate">{entry.error} · {entry.label}</div>
                    {:else if detail}
                        <div class="rs-detail truncate">{detail}</div>
                    {/if}

                    {#each entry.badges as badge (badge.key)}
                        <div
                            class="rs-badge-row"
                            class:rs-badge-success={badge.tone === 'success'}
                            class:rs-badge-warn={badge.tone === 'warn'}
                        >
                            {badge.text}
                        </div>
                    {/each}
                </div>
            </button>
        </ContextMenu.Trigger>
        {#if cancel}
            <ContextMenu.Content>
                <ContextMenu.Item variant="destructive" disabled={cancelling} onSelect={cancelRequest}>
                    {rs?.cancelRequest ?? 'Cancel request'}
                </ContextMenu.Item>
            </ContextMenu.Content>
        {/if}
    </ContextMenu.Root>
{/if}

<style>
    .rs-card {
        display: flex;
        width: 100%;
        background: var(--risu-theme-darkbg);
        color: var(--risu-theme-maintext);
        border: 1px solid var(--risu-theme-darkborderc);
        border-left-width: 4px;
        border-radius: 0.5rem;
        overflow: hidden;
        font-size: 0.875rem;
        padding: 0;
        text-align: left;
        font-family: inherit;
    }
    .rs-card:disabled {
        opacity: 1;
    }
    .rs-actionable {
        cursor: pointer;
    }
    .rs-accent-primary {
        border-left-color: var(--risu-theme-primary);
    }
    .rs-accent-success {
        border-left-color: var(--risu-theme-success);
    }
    .rs-accent-danger {
        border-left-color: var(--risu-theme-danger);
    }
    .rs-accent-muted {
        border-left-color: var(--risu-theme-subtext);
    }

    .rs-body {
        flex: 1;
        min-width: 0;
        padding: 10px 13px;
    }
    .rs-row1 {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .rs-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
        background: var(--risu-theme-primary);
    }
    .rs-dot-success {
        background: var(--risu-theme-success);
    }
    .rs-dot-danger {
        background: var(--risu-theme-danger);
    }
    .rs-dot-muted {
        background: var(--risu-theme-subtext);
    }
    .rs-breathe {
        animation: rs-breathe 1.5s ease-in-out infinite;
    }
    @keyframes rs-breathe {
        0%,
        100% {
            transform: scale(0.7);
            opacity: 0.5;
        }
        50% {
            transform: scale(1.15);
            opacity: 1;
        }
    }
    :global(.rs-spin) {
        animation: rs-spin 1s linear infinite;
    }
    @keyframes rs-spin {
        to {
            transform: rotate(360deg);
        }
    }

    .rs-phase {
        font-weight: 600;
    }
    .rs-chip {
        font-size: 11px;
        padding: 1px 7px;
        border-radius: 999px;
        flex-shrink: 0;
        background: var(--risu-theme-selected);
        color: var(--risu-theme-maintext);
    }
    .rs-elapsed {
        font-size: 12px;
        color: var(--risu-theme-subtext);
        font-variant-numeric: tabular-nums;
    }
    .rs-retry {
        font-size: 12px;
        color: var(--risu-theme-subtext);
    }
    .rs-right {
        margin-left: auto;
        font-size: 12px;
        color: var(--risu-theme-subtext);
        white-space: nowrap;
    }
    .rs-right b {
        color: var(--risu-theme-maintext);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
    }

    .rs-detail {
        font-size: 12px;
        color: var(--risu-theme-subtext);
        margin-top: 3px;
    }
    .rs-error {
        color: var(--risu-theme-danger);
    }
    .truncate {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .rs-badge-row {
        font-size: 12px;
        color: var(--risu-theme-subtext);
        margin-top: 5px;
    }
    .rs-badge-success {
        color: var(--risu-theme-success);
    }
    .rs-badge-warn {
        color: var(--risu-theme-warning);
    }
</style>
