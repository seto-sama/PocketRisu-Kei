import isEqual from 'fast-deep-equal'
import { applyDelta, createDelta } from '../../../shared/guardedDelta.mjs'

const identityKeys = ['chaId', 'id', 'chatId'] as const
const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

export type MergePath = Array<string | { key: string; value: string }>
export type MergeConflict = { path: MergePath } & (
    | { kind: 'order'; base: string[]; local: string[]; server: string[] }
    | { kind?: 'value'; base: unknown; local: unknown; server: unknown }
)
export type ConflictChoice = 'local' | 'server'
type ConflictResolver = (conflict: MergeConflict) => ConflictChoice

function resolveValue(base: unknown, local: unknown, server: unknown, path: MergePath, resolve?: ConflictResolver) {
    if (isEqual(base, local)) return server
    if (isEqual(base, server) || isEqual(local, server)) return local
    return resolve?.({ path, base, local, server }) === 'server' ? server : local
}

function resolveArrayOrder(
    before: Map<string, unknown>,
    ours: Map<string, unknown>,
    theirs: Map<string, unknown>,
    merged: Map<string, unknown>,
    path: MergePath,
    resolve: ConflictResolver,
) {
    const ids = (items: Map<string, unknown>) => ({ items: [...items.keys()].map(id => ({ id })) })
    const serverIds = [...theirs.keys()]
    const present = new Set(serverIds)
    const changes = createDelta(ids(before), ids(ours)).filter(change => {
        if (change.kind !== 'order') {
            const id = change.path.at(-1).value
            return change.after.exists ? merged.has(id) : !merged.has(id)
        }
        const ordered = new Set(change.before)
        const current = serverIds.filter(id => ordered.has(id))
        const oldOrder = change.before.filter(id => present.has(id))
        const newOrder = change.after.filter(id => present.has(id))
        if (isEqual(current, oldOrder) || isEqual(current, newOrder)) return true
        if (resolve({ path, base: oldOrder, local: newOrder, server: current, kind: 'order' }) === 'server')
            return false
        change.before = [...current, ...change.before.filter(id => !present.has(id))]
        return true
    })
    const ordered = applyDelta(ids(theirs), changes).items.map(item => item.id)
    return [...new Set([...ordered, ...merged.keys()])].filter(id => merged.has(id)).map(id => merged.get(id))
}

function mergeLocalChanges(
    base: unknown,
    local: unknown,
    server: unknown,
    atomicMessages = false,
    resolveConflict?: ConflictResolver,
    path: MergePath = [],
): unknown {
    if (isEqual(base, local)) return server
    if (resolveConflict && (isEqual(base, server) || isEqual(local, server))) return local
    if (Array.isArray(local) && Array.isArray(server) && (base === undefined || Array.isArray(base))) {
        const original = Array.isArray(base) ? base : []
        const lists = [original, local, server]
        const identity = identityKeys.find(
            key =>
                lists.some(list => list.length > 0) &&
                lists.every(list => list.every(item => typeof item?.[key] === 'string' && item[key])),
        )
        if (identity) {
            const byId = (list: unknown[]) => new Map<string, unknown>(list.map(item => [item[identity], item]))
            const before = byId(original),
                ours = byId(local),
                theirs = byId(server)
            const merged = new Map<string, unknown>()
            for (const [id, item] of ours) {
                // Preserve a server deletion unless this client edited the item.
                if (before.has(id) && !theirs.has(id) && isEqual(before.get(id), item)) continue
                const itemPath = [...path, { key: identity, value: id }]
                const value =
                    identity === 'chatId' && atomicMessages
                        ? resolveValue(before.get(id), item, theirs.get(id), itemPath, resolveConflict)
                        : mergeLocalChanges(
                              before.get(id),
                              item,
                              theirs.get(id),
                              atomicMessages,
                              resolveConflict,
                              itemPath,
                          )
                if (value !== undefined) merged.set(id, value)
            }
            if (resolveConflict) {
                for (const [id, item] of before) {
                    if (ours.has(id) || !theirs.has(id) || isEqual(item, theirs.get(id))) continue
                    if (
                        resolveConflict({
                            path: [...path, { key: identity, value: id }],
                            base: item,
                            local: undefined,
                            server: theirs.get(id),
                        }) === 'server'
                    ) {
                        merged.set(id, theirs.get(id))
                    }
                }
            }
            // Preserve concurrent additions and intentional local deletions; local ordering wins.
            for (const [id, item] of theirs) {
                if (!before.has(id) && !ours.has(id)) merged.set(id, item)
            }
            if (resolveConflict) return resolveArrayOrder(before, ours, theirs, merged, path, resolveConflict)
            if (isEqual([...before.keys()], [...ours.keys()])) {
                // A field edit must not undo another client's reorder or reposition its new items.
                const order = [...theirs.keys(), ...merged.keys()]
                return [...new Set(order)].filter(id => merged.has(id)).map(id => merged.get(id))
            }
            return [...merged.values()]
        }
    }
    if (isObject(local) && isObject(server) && (base === undefined || isObject(base))) {
        const result = { ...server }
        for (const key of new Set([...Object.keys(base ?? {}), ...Object.keys(local)])) {
            if (
                Object.hasOwn(isObject(base) ? base : {}, key) === Object.hasOwn(local, key) &&
                isEqual(base?.[key], local[key])
            )
                continue
            if (!Object.hasOwn(local, key) && !resolveConflict) delete result[key]
            else {
                const value = mergeLocalChanges(base?.[key], local[key], server[key], atomicMessages, resolveConflict, [
                    ...path,
                    key,
                ])
                if (value === undefined) delete result[key]
                else Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true })
            }
        }
        return result
    }
    return resolveValue(base, local, server, path, resolveConflict)
}

export function mergeWithConflictChoices<T>(base: T | undefined, local: T, server: T, resolve: ConflictResolver): T {
    return structuredClone(mergeLocalChanges(base, local, server, true, resolve)) as T
}

export function reconcilePendingChanges<T>(base: T, local: T, server: T, atomicMessages = false) {
    return {
        mergedValue: structuredClone(mergeLocalChanges(base, local, server, atomicMessages)) as T,
        baseline: structuredClone(mergeLocalChanges(local, base, server, atomicMessages)) as T,
    }
}
