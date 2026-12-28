import { settingsPages, type SettingsPage } from '../setting/settingsMap'
import { settingsMenu, uiState } from '../stores.svelte'
import type { SettingContext, SettingItem, SettingMeta } from '../setting/types'
import {
  DISABLED_NUMBER,
  checkCondition,
  getLabel,
  getSettingValue,
  resolveText,
  setSettingValue,
} from '../setting/utils'
import type { Database } from '../storage/database.svelte'
import { promptPresetFieldPairs } from '../storage/promptPresets'
import type { SettingField } from './types'

// Rows the page draws itself (API keys, editors, lists) have no type and stay out of reach.
const editable = (item: SettingItem | SettingMeta): item is SettingItem =>
  'type' in item && !!item.type && item.type !== 'custom'

// The rows the settings screens show right now, read and written exactly as their controls do.
export function listSettings(db: Database): SettingField[] {
  const fields: SettingField[] = []
  for (const page of Object.values(settingsPages) as SettingsPage[]) {
    page.tabs?.forEach(tab => {
      for (const section of tab.sections ?? []) {
        const ctx: SettingContext = { db, target: section.target?.(db) }
        if (!checkCondition(section, ctx)) continue
        const location = [page.label(), tab.label(), section.title?.()].filter(Boolean).join(' · ')
        for (const item of section.items) {
          if (!editable(item) || !checkCondition(item, ctx)) continue
          // A missing binding or preset must not redirect its field to the database root.
          if (section.target && !ctx.target && !item.setValue) continue
          const field = toField(item, ctx, location)
          if (field) fields.push(field)
        }
      }
    })
  }
  return fields
}

// The preset a row belongs to, whether it is kept in the preset or on the database root.
function presetOf(item: SettingItem, { db, target }: SettingContext) {
  if (item.id === 'lang.llmPrompt') return db.translatorPresets[db.translatorPresetId].id
  if (target) {
    // Rows with their own setter write elsewhere.
    if (item.setValue) return
    const presets: { id: string; settings: object }[] = [
      ...db.hypaV3Presets,
      ...db.ttsPresets,
      ...db.imageGenerationPresets,
    ]
    return presets.find(({ settings }) => settings === target)?.id
  }
  const root = item.bindPath?.split('.')[0] ?? item.bindKey
  return promptPresetFieldPairs.some(([, key]) => key === root) ? db.activePromptPresetId : undefined
}

function toField(item: SettingItem, ctx: SettingContext, location: string): SettingField | null {
  const options = item.options ?? {}
  const raw = getSettingValue(item, ctx)
  const info: Record<string, unknown> = { label: getLabel(item), location, type: item.type }
  // Preset rows share one item across presets, so the bound object tells them apart.
  const base = { id: item.id, owner: ctx.target ?? ctx.db, preset: presetOf(item, ctx), info }
  const write = (value: unknown) => setSettingValue(item, value, ctx)
  switch (item.type) {
    case 'check': {
      // A reversed box shows the opposite of what it stores; the label describes what is shown.
      const shown = options.reverse ? !raw : !!raw
      return { ...base, value: shown, set: value => write(options.reverse ? !value : value) }
    }
    case 'number':
    case 'slider': {
      if (raw !== undefined && typeof raw !== 'number') return null
      const range: [number, number] = [options.min ?? -Infinity, options.max ?? Infinity]
      Object.assign(info, {
        range: [options.min, options.max],
        scale: options.multiple,
        disableable: options.disableable || undefined,
        suffix: resolveText(options.suffix),
      })
      return {
        ...base,
        value: (raw ?? options.defaultValue ?? options.min ?? 0) as number,
        range,
        decimal: true,
        disabledValue: options.disableable ? DISABLED_NUMBER : undefined,
        set: write,
      }
    }
    case 'select':
    case 'radio': {
      const choices = (options.selectOptions ?? []).filter(option => checkCondition(option, ctx))
      info.choices = choices.map(option => ({ value: option.value, label: getLabel(option) }))
      return { ...base, value: String(raw ?? ''), choices: choices.map(option => option.value), set: write }
    }
    default:
      if (raw !== undefined && typeof raw !== 'string') return null
      return { ...base, value: (raw as string | undefined) ?? '', set: write }
  }
}

const editorTabs: Record<number, string> = {
  0: 'Character editor · basics (name, description, first message)',
  1: 'Character editor · display (emotions, assets, background)',
  2: 'Character editor · advanced',
  3: 'Character editor · lorebook',
  4: 'Character editor · scripts (regex, triggers)',
  6: 'Character editor · share',
}

// What the user has open, so "this setting" or "here" can be resolved without asking.
export function describeScreen(focusedSetting: string | null) {
  if (uiState.settingsOpen) {
    const page = (Object.values(settingsPages) as SettingsPage[]).find(entry => entry.route === settingsMenu.index)
    if (!page) return 'Settings'
    const tab = page.tabs?.[page.menuKey ? settingsMenu[page.menuKey] : 0]
    const where = ['Settings', page.label(), tab?.label()].filter(Boolean).join(' · ')
    return focusedSetting ? `${where}; last focused row settings.${focusedSetting}` : where
  }
  if (uiState.botMakerMode && !uiState.sidebarDevTool) {
    return editorTabs[uiState.charConfigSubMenu] ?? 'Character editor'
  }
  return 'Chat'
}
