import type { character, folder } from './storage/database.svelte'

type CharacterOrder = (string | folder)[]

// checkCharOrder drops empty folders; retain settings so restore can recreate them.
export function moveToTrash(order: CharacterOrder, char: character) {
    char.trashTime = Date.now()
    const source = order.find((entry): entry is folder => typeof entry !== 'string' && entry.data.includes(char.chaId))
    if (source) {
        const { data: _data, ...folderSettings } = source
        char.trashFolder = folderSettings
    }
}

export function restoreFromTrash(order: CharacterOrder, char: character) {
    const saved = char.trashFolder
    char.trashTime = undefined
    char.trashFolder = undefined
    if (!saved) return
    const existing = order.find((entry): entry is folder => typeof entry !== 'string' && entry.id === saved.id)
    if (!existing) {
        order.push({ ...saved, data: [char.chaId] })
    } else if (!existing.data.includes(char.chaId)) {
        existing.data.push(char.chaId)
    }
}
