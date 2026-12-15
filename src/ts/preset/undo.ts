import { language } from 'src/lang'
import { DBState } from '../stores.svelte'
import { requestImmediateSave } from '../globalApi.svelte'
import { cloneChatValue } from '../storage/chatWorkingCopy'
import type { Database } from '../storage/database.svelte'
import { recordPatchUndo } from '../undo'

const indexedSelections = [
    ['personas', 'selectedPersona'],
    ['themePresets', 'themePresetsId'],
    ['hypaV3Presets', 'hypaV3PresetId'],
    ['translatorPresets', 'translatorPresetId'],
    ['imageGenerationPresets', 'imageGenerationPresetId'],
    ['ttsPresets', 'ttsPresetId'],
] as const

export function withPresetUndo<T>(keys: (keyof Database)[], change: () => T, message = language.presetDeleted): T {
    function read() {
        return cloneChatValue(Object.fromEntries(keys.map(key => [key, DBState.db[key]])))
    }
    const before = read()
    const result = change()
    recordPatchUndo({
        before,
        after: read(),
        read,
        write: async restored => {
            const db = DBState.db
            const selections = indexedSelections
                .filter(([collection]) => keys.includes(collection))
                .map(([collection, selection]) => ({
                    collection,
                    selection,
                    id: db[collection][db[selection]]?.id,
                }))
            Object.assign(db, restored)
            for (const { collection, selection, id } of selections) {
                const index = db[collection].findIndex(item => item.id === id)
                if (index >= 0) db[selection] = index
            }
            await requestImmediateSave({ requireSuccess: true })
        },
        message,
    })
    void requestImmediateSave()
    return result
}
