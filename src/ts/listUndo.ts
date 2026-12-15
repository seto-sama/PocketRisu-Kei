import { tick } from 'svelte'
import { language } from 'src/lang'
import { alertConfirm } from './alert.svelte'
import { requestImmediateSave } from './globalApi.svelte'
import { DBState } from './stores.svelte'
import { ensureChatHydrated } from './storage/chatStorage'
import { cloneChatValue } from './storage/chatWorkingCopy'
import { recordPatchUndo } from './undo'

type ListOwner =
    | { key: string }
    | { presetId: string }
    | { moduleId: string; key: string }
    | { characterId: string; chatId?: string; key: string }

type Holder = Record<string, unknown>

function keyOf(holder: object, list: unknown) {
    return Object.keys(holder).find(key => (holder as Holder)[key] === list)
}

// Editors receive lists as bound props, so the owner is found by identity and kept as a stable path.
function locate(list: unknown): ListOwner | undefined {
    if (!Array.isArray(list)) return undefined
    const db = DBState.db
    let key = keyOf(db, list)
    // presetRegex mirrors the active prompt preset, so undo follows the preset rather than the slot.
    if (key === 'presetRegex') return { presetId: db.activePromptPresetId }
    if (key) return { key }
    for (const module of db.modules) {
        key = keyOf(module, list)
        if (key) return { moduleId: module.id, key }
    }
    for (const character of db.characters) {
        key = keyOf(character, list)
        if (key) return { characterId: character.chaId, key }
        for (const chat of character.chats) {
            key = keyOf(chat, list)
            if (key) return { characterId: character.chaId, chatId: chat.id, key }
        }
    }
}

function must<T>(value: T | undefined): T {
    if (!value) throw new Error(language.deletionUndoUnavailable)
    return value
}

function resolve(owner: ListOwner): [Holder, string] {
    const db = DBState.db
    const at = (holder: object, key: string): [Holder, string] => [holder as Holder, key]
    if ('presetId' in owner)
        return db.activePromptPresetId === owner.presetId
            ? at(db, 'presetRegex')
            : at(must(db.botPresets.find(item => item.id === owner.presetId)), 'regex')
    if ('moduleId' in owner) return at(must(db.modules.find(item => item.id === owner.moduleId)), owner.key)
    if (!('characterId' in owner)) return at(db, owner.key)
    const character = must(db.characters.find(item => item.chaId === owner.characterId && !item.trashTime))
    return owner.chatId
        ? at(must(character.chats.find(item => item.id === owner.chatId && !item._placeholder)), owner.key)
        : at(character, owner.key)
}

export async function removeWithUndo(
    lists: unknown[],
    remove: () => void,
    message: string,
    confirmMessage: string,
    { confirm = false }: { confirm?: boolean } = {},
): Promise<boolean> {
    const owners = [...new Set(lists)].map(locate)
    const restorable = owners.every((owner): owner is ListOwner => !!owner)
    if ((confirm || !restorable) && !(await alertConfirm(confirmMessage))) return false
    if (!restorable) {
        remove()
        return true
    }
    // Keyed per list so the delta merges each list on its own instead of comparing them as one value.
    const read = () =>
        cloneChatValue(
            Object.fromEntries(
                owners.map((owner, index) => {
                    const [holder, key] = resolve(owner)
                    return [index, holder[key]]
                }),
            ),
        )
    const before = read()
    remove()
    // Bound props write back through effects.
    await tick()
    const characterIds = owners.flatMap(owner => ('characterId' in owner && !owner.chatId ? [owner.characterId] : []))
    const chatTargets = owners.flatMap(owner =>
        'characterId' in owner && owner.chatId ? [{ characterId: owner.characterId, chatId: owner.chatId }] : [],
    )
    recordPatchUndo({
        before,
        after: read(),
        read,
        prepare: async () => {
            for (const { characterId, chatId } of chatTargets) {
                const character = must(DBState.db.characters.find(item => item.chaId === characterId))
                const index = character.chats.findIndex(chat => chat.id === chatId)
                if (index >= 0) await ensureChatHydrated(character, index)
            }
        },
        write: async restored => {
            owners.forEach((owner, index) => {
                const [holder, key] = resolve(owner)
                holder[key] = restored[index]
            })
            await requestImmediateSave({ characterIds, chatTargets, requireSuccess: true })
        },
        message,
    })
    return true
}
