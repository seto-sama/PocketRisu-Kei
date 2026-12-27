import { DBState } from '../stores.svelte'

export function textareaScale(step: number) {
  return 1 + step / (step > 0 ? 5 : 10)
}

export function updateGuisize() {
  const root = document.querySelector(':root') as HTMLElement
  if (!root) return
  root.style.setProperty('--sidebar-size', 24 + 4 * DBState.db.sideBarSize + 'rem')
}
