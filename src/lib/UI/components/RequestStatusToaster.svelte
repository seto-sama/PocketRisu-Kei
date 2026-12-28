<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { requestStatuses, isTerminalPhase, clearStatus } from 'src/ts/status/requestStatus'
  import { toastLayer } from 'src/ts/gui/overlayStack'
  import { language } from 'src/lang'
  import RequestStatusToast, { phaseColor } from './RequestStatusToast.svelte'
  const RETENTION_MS = 4000
  const shown = new Set<string>()
  const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let folded = $state(false)
  const fold = () => (folded = true)

  function toastId(id: string): string {
    return `req:${id}`
  }

  function hide(id: string): void {
    shown.delete(id)
    toast.dismiss(toastId(id))
  }

  function scheduleDismiss(id: string): void {
    if (dismissTimers.has(id)) return
    const t = setTimeout(() => {
      dismissTimers.delete(id)
      hide(id)
      clearStatus(id)
    }, RETENTION_MS)
    dismissTimers.set(id, t)
  }
  $effect(() => {
    const entries = [...requestStatuses]
    const hideAll = folded
    untrack(() => {
      for (const [id, entry] of entries) {
        if (!hideAll && !shown.has(id)) {
          shown.add(id)
          toast.custom(RequestStatusToast, {
            id: toastId(id),
            duration: Number.POSITIVE_INFINITY,
            componentProps: { id, onFold: fold },
            classes: { toast: 'risu-request-toast' },
            // hide() also triggers this, but clears the ID first.
            onDismiss: () => {
              if (shown.has(id)) fold()
            },
          })
        }
        if (isTerminalPhase(entry.phase)) {
          scheduleDismiss(id)
        } else if (dismissTimers.has(id)) {
          // A retry can reuse the generation ID; cancel dismissal if it becomes live again.
          clearTimeout(dismissTimers.get(id))
          dismissTimers.delete(id)
        }
      }
      for (const id of [...shown]) {
        if (hideAll || (!requestStatuses.has(id) && !dismissTimers.has(id))) hide(id)
      }
    })
  })
  onDestroy(() => {
    for (const t of dismissTimers.values()) clearTimeout(t)
    dismissTimers.clear()
  })
</script>

{#if folded && requestStatuses.size > 0}
  <button
    type="button"
    class="edge-handle"
    style:z-index={toastLayer}
    data-risu-dialog-interactive
    aria-label={language.requestStatus.unfold}
    onclick={event => {
      event.stopPropagation()
      folded = false
    }}
  >
    {#each requestStatuses as [id, entry] (id)}
      <span class={['edge-bar', phaseColor(entry.phase), { 'edge-live': !isTerminalPhase(entry.phase) }]}></span>
    {/each}
  </button>
{/if}

<style>
  /* Leave room for the top-right close buttons. */
  .edge-handle {
    position: fixed;
    top: 40px;
    right: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 4px 0 4px 12px;
    pointer-events: auto;
    animation: edge-in calc(200ms * var(--risu-animation-duration-multiplier)) ease-out;
  }
  .edge-bar {
    width: 5px;
    height: 36px;
    border-radius: calc(4px * var(--risu-radius-scale)) 0 0 calc(4px * var(--risu-radius-scale));
    background: currentColor;
    transition: width calc(150ms * var(--risu-animation-duration-multiplier));
  }
  .edge-handle:hover .edge-bar {
    width: 8px;
  }
  .edge-live {
    animation: edge-breathe 1.5s ease-in-out infinite;
  }
  @keyframes edge-in {
    from {
      transform: translateX(100%);
    }
  }
  @keyframes edge-breathe {
    50% {
      opacity: 0.45;
    }
  }
</style>
