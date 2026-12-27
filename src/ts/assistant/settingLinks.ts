import { findSettingItem, openSetting } from '../setting/searchIndex'
import { settingsPages, type SettingsPage } from '../setting/settingsMap'
import { getLabel } from '../setting/utils'

const { addon, modelPreset, persona, promptPreset } = settingsPages

// Where data shared by all cards is edited, by its key.
const pages: [RegExp, { page: SettingsPage; subTab?: number }][] = [
  [/^persona\b/, { page: persona }],
  [/^prompt\./, { page: promptPreset, subTab: 1 }],
  [/^cbs\.preset\./, { page: promptPreset, subTab: 3 }],
  [/^bindings\.default\./, { page: modelPreset, subTab: 2 }],
  [/^modules?\b|\.module\./, { page: addon, subTab: 1 }],
]

export function settingLink(target: string) {
  const row = target.startsWith('settings.') ? findSettingItem(target.slice('settings.'.length)) : undefined
  const place = row ?? pages.find(([key]) => key.test(target))?.[1]
  if (!place) return
  const { page, subTab } = place
  const names = [page.label(), page.tabs?.[subTab]?.label(), row && getLabel(row.item)]
  return { name: names.filter(Boolean).join(' · '), open: () => openSetting({ page, subTab, itemId: row?.itemId }) }
}
