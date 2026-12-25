import { completeMenuOrder } from './composerMenuOrder'
import { isSidebarMenuDivider, normalizeMenuKeys } from './sidebarMenuOrder'

// Above the first divider: toolbar. Below the second: menu. Between: menu only on narrow screens.
const DEFAULT_MESSAGE_MENU_ORDER = [
  'translate',
  'edit',
  'divider:narrow',
  'copy',
  'tts',
  'remove',
  'divider:menu',
  'addImage',
  'role',
  'bookmark',
  'branch',
  'disable',
  'disableAbove',
] as const
export type MessageMenuKey = (typeof DEFAULT_MESSAGE_MENU_ORDER)[number]
export type MessageActionId = Exclude<MessageMenuKey, `divider:${string}`>

export function isMessageAction(key: MessageMenuKey): key is MessageActionId {
  return !isSidebarMenuDivider(key)
}

export function normalizeMessageMenuOrder(value: unknown): MessageMenuKey[] {
  const known: readonly string[] = DEFAULT_MESSAGE_MENU_ORDER
  return completeMenuOrder(
    normalizeMenuKeys(value).filter(key => known.includes(key)),
    known,
  ) as MessageMenuKey[]
}

export function placeMessageActions(
  order: MessageMenuKey[],
  hidden: string[],
  { narrow, editing, hasMenu }: { narrow: boolean; editing: boolean; hasMenu: boolean },
) {
  const menuStart = !hasMenu
    ? order.length
    : narrow
      ? order.findIndex(isSidebarMenuDivider)
      : order.findLastIndex(isSidebarMenuDivider)
  const shown = (keys: MessageMenuKey[]) => keys.filter(isMessageAction).filter(id => !hidden.includes(id))
  const toolbar = shown(order.slice(0, menuStart))
  const menu = shown(order.slice(menuStart))
  // The edit button also finishes an edit, so it stays reachable meanwhile.
  if (!editing || toolbar.includes('edit')) return { toolbar, menu }
  return { toolbar: ['edit' as const, ...toolbar], menu: menu.filter(id => id !== 'edit') }
}
