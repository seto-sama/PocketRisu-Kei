import type { Attachment } from 'svelte/attachments'
import { popUpEditorStore } from '../stores.svelte'

export const POPUP_EDITOR_REQUEST_EVENT = 'pocketrisu:popup-editor-request'

export function requestPopupEditor(field: HTMLElement | null): boolean {
  if (!field || popUpEditorStore.open) return false
  return !field.dispatchEvent(new CustomEvent(POPUP_EDITOR_REQUEST_EVENT, { cancelable: true }))
}

export function onPopupEditorRequest(open: () => void): Attachment<HTMLElement> {
  return field => {
    const handle = (event: Event) => {
      event.preventDefault()
      open()
    }
    field.addEventListener(POPUP_EDITOR_REQUEST_EVENT, handle)
    return () => field.removeEventListener(POPUP_EDITOR_REQUEST_EVENT, handle)
  }
}
