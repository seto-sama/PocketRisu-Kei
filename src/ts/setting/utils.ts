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

const bindingPath = (item: SettingItem) => (item.bindPath ?? item.bindKey ?? '').split('.')

export function getSettingValue(item: SettingItem, ctx: SettingContext): unknown {
  if (item.getValue) return item.getValue(DBState.db, ctx)
  const value: unknown = bindingPath(item).reduce((object, key) => object?.[key], ctx.target ?? DBState.db)
  return value === undefined ? item.options?.defaultValue : value
}

export function setSettingValue(item: SettingItem, newValue: unknown, ctx: SettingContext): void {
  if (item.setValue) {
    item.setValue(DBState.db, newValue, ctx)
  } else {
    const path = bindingPath(item)
    const key = path.pop()!
    const owner = path.reduce((object, part) => (object[part] ??= {}), ctx.target ?? DBState.db)
    owner[key] = newValue
  }
  item.onChange?.(newValue, ctx)
}

export function checkCondition({ condition }: Pick<SettingMeta, 'condition'>, ctx: SettingContext): boolean {
  return !condition || !!condition(ctx)
}

export function commitSettingValue(item: SettingItem, value: unknown, ctx: SettingContext) {
  untrack(() => {
    if (value !== getSettingValue(item, ctx)) setSettingValue(item, value, ctx)
  })
}
