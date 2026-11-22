import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { deepTouch } from '../gui/deepTouch.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { moduleUpdate } from './modules'

/** Re-derives module-provided state whenever module content or the active module set changes. */
export function startModuleSync() {
    $effect.root(() => {
        $effect(() => {
            const db = DBState.db
            if (!db.characters) return
            try { deepTouch(db.modules) } catch (e) {
                console.warn('[ModuleUpdate] deepTouch(modules) failed:', e)
                return
            }
            db.enabledModules
            db.enabledModules?.length
            db.personaEnabledModules
            db.showPersonaInSidebar
            db.selectedPersona
            const char = db.characters[selIdState.selId]
            const chat = char?.chats?.[getChatPage(char)]
            chat?.bindedPersona
            chat?.modules?.length
            char?.hideChatIcon
            char?.backgroundHTML
            db.moduleIntergration
            moduleUpdate()
        })
    })
}
