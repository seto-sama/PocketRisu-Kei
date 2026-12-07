<script lang="ts">
    import { onDestroy, untrack } from 'svelte'
    import { toast } from 'svelte-sonner'
    import { requestStatuses, isTerminalPhase, clearStatus } from 'src/ts/status/requestStatus'
    import RequestStatusToast from './RequestStatusToast.svelte'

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
            clearStatus(id)
        }, RETENTION_MS)
        dismissTimers.set(id, t)
    }

    $effect(() => {
        const entries = [...requestStatuses]
        untrack(() => {
            for (const [id, entry] of entries) {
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
                if (!requestStatuses.has(id) && !dismissTimers.has(id)) {
                    shown.delete(id)
                    toast.dismiss(toastId(id))
                }
            }
        })
    })

    onDestroy(() => {
        for (const t of dismissTimers.values()) clearTimeout(t)
        dismissTimers.clear()
    })
</script>
