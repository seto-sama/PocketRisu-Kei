import { SvelteMap } from 'svelte/reactivity'

type Cancellation = () => void | Promise<void>

export interface RequestStatusActions {
    onActivate?: () => void
    onCancel?: Cancellation
    onServerCancel?: Cancellation
}

// Keep callbacks outside the serializable request status entries.
const actions = new SvelteMap<string, RequestStatusActions>()

export function setRequestStatusActions(
    id: string,
    { onActivate, onCancel, onServerCancel }: RequestStatusActions,
): void {
    actions.set(id, { onActivate, onCancel, onServerCancel })
}

export function updateRequestStatusActions(id: string, patch: RequestStatusActions): void {
    actions.set(id, { ...actions.get(id), ...patch })
}

export function clearRequestStatusAction(id: string): void {
    actions.delete(id)
}

export function hasRequestStatusAction(id: string): boolean {
    return !!actions.get(id)?.onActivate
}

export function activateRequestStatus(id: string): boolean {
    const action = actions.get(id)?.onActivate
    if (!action) return false
    action()
    return true
}

export function getRequestCancellation(id: string): Cancellation | undefined {
    const { onCancel, onServerCancel } = actions.get(id) ?? {}
    if (!onServerCancel || !onCancel) return onServerCancel ?? onCancel
    return async () => {
        // Keep the local observer attached if the server rejects cancellation.
        await onServerCancel()
        await onCancel()
    }
}
