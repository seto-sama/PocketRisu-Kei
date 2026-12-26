import { isMobile } from '../platform'
import { DBState } from '../stores.svelte'

// Follows the chat-input send key setting so every composer sends the same way.
export function isSendKey(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.isComposing) return false
  const mode = isMobile ? DBState.db.sendKeyMobile : DBState.db.sendKeyPC
  switch (mode) {
    case 'enter':
      return !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
    case 'ctrl-enter':
      return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
    case 'shift-enter':
      return event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
    default:
      return false
  }
}
