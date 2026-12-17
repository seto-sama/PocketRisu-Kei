import { hotkeyActionGroups, hotkeyActions, type MobileGestures } from '../defaulthotkeys'
import { needsMotionPermission } from '../gui/shakeGesture'
import { settingGroup } from './boundSetting'
import type { SettingItem, SettingMeta } from './types'

const setting = settingGroup('hotkey')
const sendKeys = {
  selectOptions: [
    { value: 'enter', labelKey: 'sendKeyEnter' },
    { value: 'ctrl-enter', labelKey: 'sendKeyCtrlEnter' },
    { value: 'shift-enter', labelKey: 'sendKeyShiftEnter' },
    { value: 'button', labelKey: 'sendKeyButton' },
  ],
}

export const hotkeyItems = (group: keyof typeof hotkeyActionGroups): SettingMeta[] =>
  hotkeyActionGroups[group].map(action => ({
    id: `hotkey.${action}`,
    labelKey: `hotkeyDesc.${action}`,
    condition: ({ db }) => db.hotkeys?.some(hotkey => hotkey.action === action),
  }))

export const hotkeyChatInputItems: (SettingItem | SettingMeta)[] = [
  setting('radio', 'sendKeyPC', {
    options: sendKeys,
    keywords: ['send', 'enter', 'keyboard', 'submit', 'pc', 'desktop'],
  }),
  setting('radio', 'sendKeyMobile', {
    options: sendKeys,
    keywords: ['send', 'enter', 'keyboard', 'submit', 'mobile'],
  }),
  ...hotkeyItems('chatInput'),
]

const gestureItem = (gesture: keyof MobileGestures, labelKey: string): SettingItem => ({
  id: `gesture.${gesture}`,
  type: 'select',
  labelKey,
  bindPath: `mobileGestures.${gesture}`,
  options: {
    selectOptions: [
      { value: '', labelKey: 'none' },
      ...hotkeyActions.map(action => ({ value: action, labelKey: `hotkeyDesc.${action}` })),
    ],
  },
})

export const tapGestureItems = [
  gestureItem('twoFingerTap', 'twoFingerTap'),
  gestureItem('threeFingerTap', 'threeFingerTap'),
  gestureItem('fourFingerTap', 'fourFingerTap'),
]

export const shakeGestureItems: (SettingItem | SettingMeta)[] = [
  gestureItem('shake', 'shakeGestureAction'),
  {
    id: 'gesture.shakeConfirm',
    type: 'check',
    labelKey: 'shakeGestureConfirmToggle',
    helpKey: 'shakeGestureConfirm',
    bindPath: 'mobileGestures.shakeConfirm',
    condition: ({ db }) => !!db.mobileGestures?.shake,
  },
  {
    id: 'gesture.motionPermission',
    labelKey: 'motionPermission',
    condition: ({ db }) => !!db.mobileGestures?.shake && needsMotionPermission(),
  },
]
