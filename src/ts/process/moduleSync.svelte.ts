import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { deepTouch } from '../gui/deepTouch.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { moduleUpdate } from './modules'

export function startModuleSync() {
    $effect.root(() => {
        $effect(() => {
            const db = DBState.db
            if (!db.characters) return
            try {
                deepTouch(db.modules)
            } catch (e) {
                console.warn('[ModuleUpdate] deepTouch(modules) failed:', e)
                return
            }
            void db.enabledModules
            void db.enabledModules?.length
            void db.personaEnabledModules
            void db.showPersonaInSidebar
            void db.selectedPersona
            const char = db.characters[selIdState.selId]
            const chat = char?.chats?.[getChatPage(char)]
            void chat?.bindedPersona
            void chat?.modules?.length
            void char?.hideChatIcon
            void char?.backgroundHTML
            void db.moduleIntergration
            moduleUpdate()
        })
    })
}
