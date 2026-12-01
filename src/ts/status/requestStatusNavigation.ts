import { navigateToChatMessage } from '../chatMessageNavigation'
import { DBState, uiState } from '../stores.svelte'
import { findRequestStatusChatTarget } from './requestStatusTarget'

export function navigateToRequestStatusChat(requestChatId: string, characterId?: string): boolean {
    const target = findRequestStatusChatTarget(DBState.db, requestChatId, characterId)
    if (!target) return false

    if (!navigateToChatMessage({ ...target, exact: true })) return false
    uiState.settingsOpen = false
    return true
}
