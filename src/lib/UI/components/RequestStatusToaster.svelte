<script lang="ts">
    // The req: namespace avoids collisions with confirm and error toasts.
    import { onDestroy } from 'svelte'
    import { toast } from 'svelte-sonner'
    import { requestStatuses, isTerminalPhase, clearStatus } from 'src/ts/status/requestStatus'
    import RequestStatusToast from './RequestStatusToast.svelte'

    // Let users read final token and cache savings before dismissal.
    const RETENTION_MS = 4000

    const shown = new Set<string>()
    const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>()

    function toastId(id: string): string {
        return `req:${id}`
    }

    function scheduleDismiss(id: string): void {
        if (dismissTimers.has(id)) return
        const t = setTimeout(() => {
            dismissTimers.delete(id)
            shown.delete(id)
            toast.dismiss(toastId(id))
            // Drop the store entry too so the map doesn't grow unbounded.
            clearStatus(id)
        }, RETENTION_MS)
        dismissTimers.set(id, t)
    }

    // Dismissed request toasts stay hidden until their store entry clears.
    const unsub = requestStatuses.subscribe((map) => {
        for (const [id, entry] of map) {
            if (!shown.has(id)) {
                shown.add(id)
                toast.custom(RequestStatusToast, {
                    id: toastId(id),
                    duration: Number.POSITIVE_INFINITY,
                    componentProps: { id },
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
            if (!map.has(id) && !dismissTimers.has(id)) {
                shown.delete(id)
                toast.dismiss(toastId(id))
            }
        }
    })

    onDestroy(() => {
        unsub()
        for (const t of dismissTimers.values()) clearTimeout(t)
        dismissTimers.clear()
    })
</script>
