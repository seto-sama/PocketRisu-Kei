import { isSidebarMenuDivider } from './sidebarMenuOrder'

// Wide actions move from the toolbar into the menu on narrow screens.
const SECTIONS = ['always', 'wide', 'menu'] as const
type MessageActionSection = (typeof SECTIONS)[number]

const DEFAULT_MESSAGE_ACTIONS = [
  { id: 'translate', place: 'always' },
  { id: 'edit', place: 'always' },
  { id: 'copy', place: 'wide' },
  { id: 'tts', place: 'wide' },
  { id: 'remove', place: 'wide' },
  { id: 'addImage', place: 'menu' },
  { id: 'role', place: 'menu' },
  { id: 'bookmark', place: 'menu' },
  { id: 'branch', place: 'menu' },
  { id: 'disable', place: 'menu' },
  { id: 'cut', place: 'menu' },
] as const
export type MessageActionId = (typeof DEFAULT_MESSAGE_ACTIONS)[number]['id']
export type MessageMenuKey = MessageActionId | 'divider:narrow' | 'divider:menu'

// RisuAI saves the same field but ignores `section`, where a hidden action returns to.
export type MessageActionSetting =
  | { id: MessageActionId; place: MessageActionSection }
  | { id: MessageActionId; place: 'hidden'; section: MessageActionSection }

const setting = (id: MessageActionId, section: MessageActionSection, hidden: boolean): MessageActionSetting =>
  hidden ? { id, place: 'hidden', section } : { id, place: section }

export function normalizeMessageActions(value: unknown): MessageActionSetting[] {
  const actions = new Map<MessageActionId, MessageActionSetting>()
  for (const saved of [...(Array.isArray(value) ? value : []), ...DEFAULT_MESSAGE_ACTIONS]) {
    const known = DEFAULT_MESSAGE_ACTIONS.find(action => action.id === saved?.id)
    if (!known || actions.has(known.id)) continue
    const hidden = saved.place === 'hidden'
    const section = SECTIONS.find(name => name === (hidden ? saved.section : saved.place)) ?? known.place
    actions.set(known.id, setting(known.id, section, hidden))
  }
  return [...actions.values()]
}

export function isMessageAction(key: MessageMenuKey): key is MessageActionId {
  return !isSidebarMenuDivider(key)
}

// The editor shows one list with a divider before the wide and menu sections.
export function messageMenuLayout(actions: MessageActionSetting[]): { keys: MessageMenuKey[]; hidden: string[] } {
  const keysIn = (section: MessageActionSection) =>
    actions
      .filter(action => (action.place === 'hidden' ? action.section : action.place) === section)
      .map(({ id }) => id)
  return {
    keys: [...keysIn('always'), 'divider:narrow', ...keysIn('wide'), 'divider:menu', ...keysIn('menu')],
    hidden: actions.filter(action => action.place === 'hidden').map(({ id }) => id),
  }
}

export function messageActionsFromLayout(keys: MessageMenuKey[], hidden: string[]): MessageActionSetting[] {
  let section = 0
  return keys.flatMap(key => {
    if (isMessageAction(key)) return setting(key, SECTIONS[section], hidden.includes(key))
    section += 1
    return []
  })
}

export function placeMessageActions(
  actions: MessageActionSetting[],
  { narrow, editing, hasMenu }: { narrow: boolean; editing: boolean; hasMenu: boolean },
) {
  const idsIn = (sections: readonly MessageActionSection[]) =>
    sections.flatMap(section => actions.filter(({ place }) => place === section).map(({ id }) => id))
  const menuStart = !hasMenu ? SECTIONS.length : narrow ? 1 : 2
  const toolbar = idsIn(SECTIONS.slice(0, menuStart))
  const menu = idsIn(SECTIONS.slice(menuStart))
  // The edit button also finishes an edit, so it stays reachable meanwhile.
  if (!editing || toolbar.includes('edit')) return { toolbar, menu }
  return { toolbar: ['edit' as const, ...toolbar], menu: menu.filter(id => id !== 'edit') }
}
