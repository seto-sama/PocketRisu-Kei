import type { Component } from 'svelte'
import type { language } from 'src/lang'
import type { InputCommitMode } from '../inputCommit'
import type { Database } from '../storage/database.svelte'

export interface SettingProps {
  item: SettingItem
  ctx: SettingContext
}
export interface SettingContext {
  db: Database
  // Optional binding root. Defaults to db.
  target?: object
}
export type SettingType = 'check' | 'text' | 'number' | 'textarea' | 'slider' | 'select' | 'radio' | 'custom'

// The first option is the fallback when a stored value is no longer offered, so list the safest one first.
export interface SelectOption {
  value: string
  label?: string
  // Takes precedence over label.
  labelKey?: string
  condition?: (ctx: SettingContext) => boolean
}
export interface SettingOptions {
  reverse?: boolean
  min?: number
  max?: number
  step?: number
  fixed?: number // Decimal places for slider
  disableable?: boolean // Allow -1000 to disable (slider/number)
  customText?: (value: number) => string // Replaces the slider's number input
  clampInput?: boolean
  multiple?: number // Multiplier for display value
  selectOptions?: SelectOption[]
  // Functions are for translated text, which must not be read at module load.
  placeholder?: string | (() => string)
  suffix?: string | (() => string)
  suggestions?: string[] // Optional datalist suggestions; free-form input remains allowed
  // Display value when undefined; also restored when a disableable numeric field is enabled.
  defaultValue?: unknown
  showTokenCount?: boolean
  inputClassName?: string
  commitMode?: InputCommitMode // Textarea only
  stacked?: boolean // Puts a custom control below its label
}
// Everything search and a row need. Without a type, the page draws the control.
export interface SettingMeta {
  id: string
  // Key in the language file, dotted for nested groups.
  labelKey?: string
  // For labels that are not a single key.
  label?: () => string
  helpKey?: keyof typeof language.help
  // Target and label of the {{setting}} link in the help text.
  helpLink?: { labelKey: string; settingId: string }
  keywords?: string[]
  condition?: (ctx: SettingContext) => boolean
}
export interface SettingItem extends SettingMeta {
  type: SettingType
  bindKey?: keyof Database

  // Nested binding path, e.g. 'promptSettings.assistantPrefill'; wins over bindKey.
  bindPath?: string
  options?: SettingOptions
  // The control of a custom item.
  component?: Component<never>
  componentProps?: Record<string, unknown>
  getValue?: (db: Database, ctx?: SettingContext) => unknown
  setValue?: (db: Database, val: unknown, ctx?: SettingContext) => void
  onChange?: (val: unknown, ctx: SettingContext) => void
}
