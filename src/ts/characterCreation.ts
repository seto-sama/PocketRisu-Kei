import { alertAddCharacter } from './alert.svelte'
import { createBlankChar } from './blankCharacter'
import { importCharacterProcess } from './characterCards'
import { importCharacterPackage } from './characterPackage'
import { changeChar } from './characters'
import { checkCharOrder } from './globalApi.svelte'
import { getDatabase } from './storage/database.svelte'
import { overlayState, selectCharacter } from './stores.svelte'
import { selectFileByDom } from './util'

async function importCharactersAndPackages() {
    const files = await selectFileByDom(['*'], 'multiple')
    if (!files.length) return
    const existingCharacterIds = new Set(getDatabase().characters.map(character => character.chaId))

    for (const file of files) {
        if (file.name.toLowerCase().endsWith('.zip')) {
            await importCharacterPackage({
                name: file.name,
                data: new Uint8Array(await file.arrayBuffer()),
            })
        } else {
            await importCharacterProcess({ name: file.name, data: file })
            checkCharOrder()
        }
    }
    return getDatabase().characters.findLast(
        character => !character.trashTime && !existingCharacterIds.has(character.chaId),
    )?.chaId
}

export async function addCharacter(
    arg: {
        reseter?: () => void
    } = {},
) {
    const r = await alertAddCharacter()
    let characterId: string | undefined
    switch (r) {
        case 'importFromRealm':
            selectCharacter(-1)
            overlayState.realmOpen = true
            return
        case 'createfromScratch': {
            const character = createBlankChar()
            getDatabase().characters.push(character)
            checkCharOrder()
            characterId = character.chaId
            break
        }
        case 'importCharacter':
            characterId = await importCharactersAndPackages()
            break
        default:
            return
    }
    if (characterId) changeChar(characterId, arg)
}
