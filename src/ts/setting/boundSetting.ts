import type { SettingItem, SettingOptions, SettingType } from './types'

type SettingKey = string & SettingItem['bindKey'] & SettingItem['helpKey']

export function settingGroup(prefix: string) {
  return (type: SettingType, key: SettingKey, options: Partial<SettingItem> = {}): SettingItem => ({
    id: `${prefix}.${key}`,
    type,
    labelKey: key,
    bindKey: key,
    helpKey: key,
    ...options,
  })
}

export const wideNumber: SettingOptions = { inputClassName: 'w-(--risu-control-width)' }
