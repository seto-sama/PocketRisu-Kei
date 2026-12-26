import { isApplePlatform } from './platform'

export interface Hotkey {
  key: string
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  meta?: boolean
  disabled?: boolean
  action: string
}

export const hotkeyActionGroups = {
  chatInput: ['focusInput'],
  toolbar: ['translate', 'edit', 'remove', 'reroll', 'unreroll'],
  menu: ['home', 'settings', 'quickMenu', 'previewRequest', 'toggleLog'],
  features: ['undo', 'popupEditor', 'toggleCSS', 'keiClipboard', 'systemCopy'],
  sidebar: [
    'toggleSidebar',
    'quickSettings',
    'toggleSidebarView',
    'presets',
    'persona',
    'modelSelect',
    'prevChar',
    'nextChar',
    'scrollToActiveChar',
  ],
} as const

export function hotkeyMatches(hotkey: Hotkey | undefined, event: KeyboardEvent): boolean {
  if (!hotkey?.key || hotkey.disabled) return false
  if ((hotkey.ctrl ?? false) !== event.ctrlKey) return false
  if ((hotkey.alt ?? false) !== event.altKey) return false
  if ((hotkey.shift ?? false) !== event.shiftKey) return false
  if ((hotkey.meta ?? false) !== event.metaKey) return false
  if (hotkey.key.toLowerCase() !== event.key.toLowerCase()) return false

  // Shift alone only types capitals, so a Shift-only hotkey must not swallow text entry.
  if (!hotkey.ctrl && !hotkey.alt && !hotkey.meta) {
    const activeElement = document.activeElement as HTMLElement | null
    if (activeElement?.tagName === 'INPUT' || activeElement?.tagName === 'TEXTAREA') return false
  }
  return true
}

export const defaultHotkeys: Hotkey[] = [
  { key: 'r', ctrl: true, alt: true, action: 'reroll' },
  { key: 'f', ctrl: true, alt: true, action: 'unreroll' },
  { key: 't', ctrl: true, alt: true, action: 'translate' },
  { key: 'd', ctrl: true, alt: true, action: 'remove' },
  { key: 'e', ctrl: true, alt: true, action: 'edit' },
  { key: 's', ctrl: true, action: 'settings' },
  { key: 'h', ctrl: true, action: 'home' },
  { key: 'p', ctrl: true, action: 'presets' },
  { key: 'e', ctrl: true, action: 'persona' },
  { key: 'm', ctrl: true, action: 'modelSelect' },
  { key: '.', ctrl: true, action: 'toggleCSS' },
  { key: '[', ctrl: true, action: 'prevChar' },
  { key: ']', ctrl: true, action: 'nextChar' },
  { key: '`', ctrl: true, action: 'quickMenu' },
  { key: 'b', ctrl: true, action: 'toggleSidebar' },
  { key: 'q', ctrl: true, action: 'quickSettings' },
  { key: 'q', ctrl: true, alt: true, action: 'toggleSidebarView' },
  { key: 'l', ctrl: true, action: 'toggleLog' },
  { key: 'u', ctrl: true, action: 'previewRequest' },
  { key: ' ', action: 'focusInput' },
  { key: 'g', ctrl: true, action: 'scrollToActiveChar' },
  { key: 'x', ctrl: true, action: 'popupEditor' },
  { key: 'z', ...(isApplePlatform ? { meta: true } : { ctrl: true }), action: 'undo' },
  { key: 'v', ctrl: true, alt: true, action: 'keiClipboard' },
  { key: 'c', ctrl: true, shift: true, action: 'systemCopy' },
]

export function hotkeyKeyLabel(key: string): string {
  return key === ' ' ? 'SPACE' : (key?.toLocaleUpperCase() ?? '')
}

export const hotkeyMetaLabel = isApplePlatform ? 'Command' : 'Win'

export function hotkeyLabels(hotkey: Hotkey): string[] {
  return [
    hotkey.meta && hotkeyMetaLabel,
    hotkey.ctrl && 'Ctrl',
    hotkey.alt && 'Alt',
    hotkey.shift && 'Shift',
    hotkeyKeyLabel(hotkey.key),
  ].filter(label => typeof label === 'string')
}

export const hotkeyActions: readonly string[] = Object.values(hotkeyActionGroups).flat()
const supportedHotkeyActions: ReadonlySet<string> = new Set(hotkeyActions)

export function isSupportedHotkey(hotkey: Hotkey): boolean {
  return supportedHotkeyActions.has(hotkey.action)
}
export interface MobileGestures {
  twoFingerTap: string
  threeFingerTap: string
  fourFingerTap: string
  shake: string
  shakeConfirm: boolean
}

export const defaultMobileGestures: MobileGestures = {
  twoFingerTap: 'keiClipboard',
  threeFingerTap: 'quickMenu',
  fourFingerTap: 'popupEditor',
  shake: 'undo',
  shakeConfirm: true,
}
