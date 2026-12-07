import { databaseToEntities, diffEntities, entitiesToDatabase, entityKey } from '../../../shared/entities.mjs'
import { writable } from 'svelte/store'
import { language } from 'src/lang'
import { applyDelta, createDelta } from '../../../shared/guardedDelta.mjs'
import { mergeWithConflictChoices, type ConflictChoice, type MergeConflict } from './patchRebase'
import type { DeltaPatch } from './nodeStorage'
import { presentSaveConflict, type ConflictPresentation } from '../gui/saveConflictPresentation'

export type ConflictSelection = 'server' | 'local' | 'both' | null

export type ConflictComparisonRequest = {
    title: string
    items: ConflictPresentation[]
    multiple?: boolean
    description?: string
    serverLabel?: string
    localLabel?: string
    submitLabel?: string
}

export type SaveConflictDialogState = ConflictComparisonRequest & {
    complete: (choices: ConflictSelection[] | null) => void
}

export const saveConflictDialog = writable<SaveConflictDialogState | null>(null)
let dialogQueue = Promise.resolve()

export class SaveConflictCancelledError extends Error {
    constructor() {
        super('Save conflict resolution cancelled')
        this.name = 'SaveConflictCancelledError'
    }
}

/** The same merge supplies the preview and the chosen result. */
export function prepareSaveConflict<T>(base: T | undefined, changes: DeltaPatch['changes'], server: T) {
    const local = applyDelta(base, changes) as T
    const items: MergeConflict[] = []
    const merged = mergeWithConflictChoices(base, local, server, conflict => {
        items.push(conflict)
        return 'local'
    })
    return {
        items,
        merged,
        resolve(choices: ConflictChoice[]) {
            let index = 0
            return mergeWithConflictChoices(base, local, server, () => choices[index++] ?? 'server')
        },
    }
}

export async function chooseConflictComparison(
    request: ConflictComparisonRequest,
    signal?: AbortSignal,
): Promise<ConflictSelection[]> {
    if (signal?.aborted) throw new SaveConflictCancelledError()

    const previous = dialogQueue
    let release!: () => void
    dialogQueue = new Promise<void>(resolve => { release = resolve })
    await previous
    try {
        if (signal?.aborted) throw new SaveConflictCancelledError()
        const choices = await new Promise<ConflictSelection[] | null>(resolve => {
            let settled = false
            const complete: SaveConflictDialogState['complete'] = selection => {
                if (settled) return
                settled = true
                signal?.removeEventListener('abort', onAbort)
                saveConflictDialog.update(current => current?.complete === complete ? null : current)
                resolve(selection)
            }
            const onAbort = () => complete(null)
            signal?.addEventListener('abort', onAbort, { once: true })
            saveConflictDialog.set({ ...request, complete })
            if (signal?.aborted) onAbort()
        })
        if (choices === null) throw new SaveConflictCancelledError()
        return choices
    } finally {
        release()
    }
}

export async function chooseSaveConflict<T>(base: T | undefined, changes: DeltaPatch['changes'], server: T, title = ''): Promise<T> {
    const plan = prepareSaveConflict(base, changes, server)
    if (plan.items.length === 0) return plan.merged
    const choices = await chooseConflictComparison({
        title: title || language.saveConflict.title,
        items: plan.items.map((item, index) => presentSaveConflict(item, index, plan.merged)),
    })
    const exclusiveChoices = choices.map(choice => {
        if (choice === 'server' || choice === 'local') return choice
        throw new Error('Exclusive save conflict choices must select one side')
    })
    return plan.resolve(exclusiveChoices)
}

export async function chooseEntitySaveConflict<T>(base: T, local: T, server: T): Promise<T> {
    const previous = new Map(databaseToEntities(base).map(entry => [entityKey(entry.target), entry]))
    const edited = new Map(databaseToEntities(local).map(entry => [entityKey(entry.target), entry]))
    const latest = new Map(databaseToEntities(server).map(entry => [entityKey(entry.target), entry]))
    const fragment = (target: any, value: any) => {
        if (target.kind === 'settings') return value ?? {}
        if (target.kind === 'character') return { characters: value ? [value] : [] }
        if (target.kind === 'character-index') return { characters: value ?? [] }
        const field = target.kind === 'collection' ? target.field : 'pluginCustomStorage'
        return value === undefined ? {} : { [field]: value }
    }
    for (const { target } of diffEntities([...previous.values()], [...edited.values()])) {
        const key = entityKey(target)
        const before = fragment(target, previous.get(key)?.value)
        const after = fragment(target, edited.get(key)?.value)
        const current = fragment(target, latest.get(key)?.value)
        const resolved = await chooseSaveConflict(before, createDelta(before, after), current)
        const value = target.kind === 'settings' ? resolved
            : target.kind === 'character' ? resolved.characters[0]
            : target.kind === 'character-index' ? resolved.characters
            : resolved[target.kind === 'collection' ? target.field : 'pluginCustomStorage']
        latest.set(key, { target, value })
    }
    const index = latest.get('character-index')
    if (index) {
        const characters = [...latest.values()].filter(entry => entry.target.kind === 'character' && entry.value !== undefined)
        const ids = new Set(characters.map(entry => entry.target.id))
        index.value = (index.value ?? []).filter(({ chaId }: any) => ids.has(chaId))
        for (const { target } of characters) {
            if (!index.value.some(({ chaId }: any) => chaId === target.id)) index.value.push({ chaId: target.id })
        }
    }
    return entitiesToDatabase([...latest.values()]) as T
}
