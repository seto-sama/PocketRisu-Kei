import { createBlankChat, fillCharacterDefaults } from '../../shared/characterDefaults.mjs'
import { type character, newChatModelDefaults } from './storage/database.svelte'

export function ensureCharacterDefaults(character: character): character {
    return fillCharacterDefaults(character, () => ({ ...createBlankChat(), ...newChatModelDefaults() }))
}

export function createBlankChar(): character {
    return ensureCharacterDefaults({} as character)
}
