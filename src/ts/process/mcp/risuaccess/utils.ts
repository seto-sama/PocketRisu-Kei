import { getCurrentCharacter, type character } from 'src/ts/storage/database.svelte'
import { DBState } from 'src/ts/stores.svelte'

export interface RisuAccessArgs {
    id?: string
    name?: string
    count?: number
    offset?: number
    fields?: readonly string[]
    names?: string[]
    data?: Record<string, unknown>
    content?: string
    keys?: string[]
    newName?: string
    alwaysActive?: boolean
    in?: string
    out?: string
    type?: string
    flag?: string
    ableFlag?: boolean
    code?: string
    assetName?: string
}

export function getCharacter(id: string): character {
    return id ? DBState.db.characters.find(c => c.chaId === id || c.name === id) : getCurrentCharacter()
}
