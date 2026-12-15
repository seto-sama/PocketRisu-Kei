import { chatProjectionBatchSize, chatProjections } from '../../../shared/chatProjections.mjs'
import { createDelta } from '../../../shared/guardedDelta.mjs'
import { emptyModelBinding, type ModelBindingSet } from '../preset/types'
import { TaskConcurrencyLimiter } from '../process/memory/taskConcurrencyLimiter'
import { forageStorage } from './autoStorage'
import { mergeHydratedChatWithMetadata, withChatCommitQueue } from './chatStorage'
import type { Chat } from './database.svelte'
import type { ChatProjection } from './nodeStorage'
import { chooseSaveConflict } from './saveConflict.svelte'
import { ConflictError } from './storageRequest'

type Owner = { chaId: string; chats: Chat[] }
type Target = { owner: Owner; chat: Chat; index: number }

function chatTargets<T extends Owner>(owners: T[]) {
    return owners.flatMap(owner => owner.chats.map((chat, index) => ({ owner, chat, index })))
}

function liveChat({ owner, chat, index }: Target) {
    const current =
        owner.chats[index] === chat ? chat : owner.chats.find(item => item === chat || (chat.id && item.id === chat.id))
    if (!current) throw new Error('Chat removed during batch operation')
    return current
}

function* chatBatches<T extends Target>(targets: T[]) {
    for (let i = 0; i < targets.length; i += chatProjectionBatchSize) {
        const batch = targets.slice(i, i + chatProjectionBatchSize)
        const missing = batch.filter(target => liveChat(target)._placeholder)
        const keys = missing.map(({ owner, chat }) => {
            if (!chat.id) throw new Error('Missing chat id')
            return { chaId: owner.chaId, chatId: chat.id }
        })
        yield { batch, missing, keys }
    }
}

async function* projectedBatches<K extends keyof ChatProjection>(targets: Target[], field: K) {
    for (const { batch, missing, keys } of chatBatches(targets)) {
        const rows = keys.length ? await forageStorage.realStorage.fetchChatProjections(field, keys) : []
        const projected = new Map(missing.map((target, index) => [target, rows[index]] as const))
        yield batch.map(target => ({ target, row: projected.get(target) }))
    }
}

// Consume remote rows in order without installing them in the live chat database.
export async function* exportChatRows<T extends Owner>(owners: T[]) {
    await forageStorage.Init()
    for (const { batch, missing, keys } of chatBatches(chatTargets(owners))) {
        const remote = keys.length ? forageStorage.realStorage.exportChats(keys) : null
        let index = 0
        try {
            for (const target of batch) {
                let body: Chat | undefined
                if (target === missing[index]) {
                    const next = await remote!.next()
                    if (next.done) throw new Error('Incomplete chat export')
                    body = next.value
                    index++
                }
                const chat = liveChat(target)
                if (!chat._placeholder) yield { owner: target.owner, chat }
                else if (body) yield { owner: target.owner, chat: mergeHydratedChatWithMetadata(body, chat) }
                else throw new Error('Chat unloaded during export')
            }
            if (remote && !(await remote.next()).done) throw new Error('Unexpected chat export row')
        } finally {
            await remote?.return(undefined)
        }
    }
}

export async function collectChatValues(owners: Owner[], field: Exclude<keyof ChatProjection, 'modelBinding'>) {
    const values: string[] = []
    for await (const batch of projectedBatches(chatTargets(owners), field)) {
        for (const { target, row } of batch) {
            const chat = liveChat(target)
            const value = chat._placeholder ? row : chatProjections[field](chat)
            if (!Array.isArray(value)) throw new Error('Incomplete chat projection')
            for (const item of value) values.push(item)
        }
    }
    return values
}

type Binding = ChatProjection['modelBinding']

async function patchBinding(chaId: string, chatId: string, name: string, base: Binding, edited: Binding) {
    const storage = forageStorage.realStorage
    while (true) {
        const changes = createDelta(base, edited)
        if (!changes.length) return
        try {
            await storage.patchChatContent(chaId, chatId, { changes })
            return
        } catch (error) {
            if (!(error instanceof ConflictError)) throw error
            const [current] = await storage.fetchChatProjections('modelBinding', [{ chaId, chatId }])
            edited = await chooseSaveConflict(base, changes, current, name)
            base = current
        }
    }
}

export async function overwriteModelBindings(
    owners: Owner[],
    scope: 'main' | 'sub',
    source: ModelBindingSet,
    progress: (count: number, total: number) => void,
) {
    const targets = chatTargets(owners)
    let count = 0
    progress(count, targets.length)
    const limiter = new TaskConcurrencyLimiter({ maxConcurrentTasks: 4 })
    const update = (current?: ModelBindingSet) => {
        const binding = current ?? emptyModelBinding()
        return scope === 'main'
            ? { ...binding, main: source.main ?? '' }
            : { ...binding, sub: source.sub ?? '', separateAux: source.separateAux, aux: { ...source.aux } }
    }
    for await (const batch of projectedBatches(targets, 'modelBinding')) {
        const { results } = await limiter.executeBatch(
            batch.map(({ target, row }) => async () => {
                const { chaId } = target.owner
                const apply = async () => {
                    const chat = liveChat(target)
                    if (!chat._placeholder) {
                        chat.modelBinding = update(chat.modelBinding)
                    } else {
                        if (!row || !chat.id) throw new Error('Missing chat binding projection')
                        await patchBinding(chaId, chat.id, chat.name, row, { modelBinding: update(row.modelBinding) })
                    }
                }
                if (row) await withChatCommitQueue(chaId, target.chat.id!, apply)
                else await apply()
                progress(++count, targets.length)
            }),
        )
        const failed = results.find(result => !result.success)
        if (failed) throw failed.error
    }
}
