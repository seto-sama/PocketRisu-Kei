import { untrack } from 'svelte'
import type { SettingItem, SettingContext, SettingMeta } from './types'
import { DBState } from '../stores.svelte'
import { language } from 'src/lang'

export function getLabel(
  item: { labelKey?: string; label?: string | (() => string) },
  texts: object = language,
): string {
  const text: unknown = item.labelKey?.split('.').reduce((value, key) => value?.[key], texts)
  return typeof text === 'string' && text ? text : (resolveText(item.label) ?? '')
}

export function resolveText(text: string | (() => string) | undefined): string | undefined {
  return typeof text === 'function' ? text() : text
}

// Stored in place of a number the user switched off.
export const DISABLED_NUMBER = -1000

export function enabledNumber({ options }: SettingItem): number {
  return Number(options?.defaultValue ?? options?.min ?? 0)
}

export function getSettingValue(item: SettingItem, ctx: SettingContext): unknown {
  if (item.getValue) return item.getValue(DBState.db, ctx)
  const root = ctx.target ?? DBState.db
  if (item.bindPath) {
    const parts = item.bindPath.split('.')
    let value = root
    for (const part of parts) {
      value = value?.[part]
    }
    return value === undefined ? item.options?.defaultValue : value
  }
  if (item.bindKey) {
    const value = root[item.bindKey]
    return value === undefined ? item.options?.defaultValue : value
  }
  return undefined
}

export function setSettingValue(item: SettingItem, newValue: unknown, ctx: SettingContext): void {
  if (item.setValue) {
    item.setValue(DBState.db, newValue, ctx)
  } else if (item.bindPath) {
    const root = ctx.target ?? DBState.db
    const parts = item.bindPath.split('.')
    let obj = root
    for (let i = 0; i < parts.length - 1; i++) {
      obj = obj[parts[i]] ??= {}
    }
    obj[parts[parts.length - 1]] = newValue
  } else if (item.bindKey) {
    const root = ctx.target ?? DBState.db
    root[item.bindKey] = newValue
  }
  if (item.onChange) item.onChange(newValue, ctx)
}

export function checkCondition(item: SettingMeta, ctx: SettingContext): boolean {
  if (!item.condition) return true
  return item.condition(ctx)
}

export function commitSettingValue(item: SettingItem, value: unknown, ctx: SettingContext) {
  untrack(() => {
    if (value !== getSettingValue(item, ctx)) setSettingValue(item, value, ctx)
  })
}
