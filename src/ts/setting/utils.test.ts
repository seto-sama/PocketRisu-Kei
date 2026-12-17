// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DBState } from '../stores.svelte'
import type { SettingContext, SettingItem } from './types'
import { getSettingValue, setSettingValue } from './utils'

function createContext(target?: object): SettingContext {
  return {
    db: DBState.db,
    target,
  }
}

describe('setting binding target', () => {
  it('reads and creates nested bindPath values on target', () => {
    const target: { promptCaching?: { ttlSec?: number } } = {}
    const item: SettingItem = {
      id: 'target.path',
      type: 'number',
      bindPath: 'promptCaching.ttlSec',
      options: { defaultValue: 600 },
    }
    const ctx = createContext(target)
    expect(getSettingValue(item, ctx)).toBe(600)
    setSettingValue(item, 900, ctx)
    expect(target.promptCaching).toEqual({ ttlSec: 900 })
    expect(getSettingValue(item, ctx)).toBe(900)
  })
})
