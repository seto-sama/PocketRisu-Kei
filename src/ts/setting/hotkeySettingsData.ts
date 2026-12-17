import { settingGroup } from './boundSetting'
import type { SettingItem } from './types'

const setting = settingGroup('hotkey')
const sendKeys = {
  selectOptions: [
    { value: 'enter', labelKey: 'sendKeyEnter' },
    { value: 'ctrl-enter', labelKey: 'sendKeyCtrlEnter' },
    { value: 'shift-enter', labelKey: 'sendKeyShiftEnter' },
    { value: 'button', labelKey: 'sendKeyButton' },
  ],
}

export const hotkeyChatScreenItems: SettingItem[] = [
  setting('radio', 'sendKeyPC', {
    options: sendKeys,
    keywords: ['send', 'enter', 'keyboard', 'submit', 'pc', 'desktop'],
  }),
  setting('radio', 'sendKeyMobile', {
    options: sendKeys,
    keywords: ['send', 'enter', 'keyboard', 'submit', 'mobile'],
  }),
]
