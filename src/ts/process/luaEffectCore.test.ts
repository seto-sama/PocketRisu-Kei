import { describe, expect, it } from 'vitest'
import { registerLuaEffectApis, type LuaEffectAdapter } from './luaCore'

describe('Lua effect API registry', () => {
  function setupAdapter() {
    const apis: Record<string, (...args: unknown[]) => unknown> = {}
    const adapter: LuaEffectAdapter = {
      canUseSafeApi: key => key === 'safe' || key === 'low',
      canUseLowLevelApi: key => key === 'low',
      invoke: (_name, args) => args[1],
    }
    registerLuaEffectApis(
      (name, handler) => {
        apis[name] = handler
      },
      () => adapter,
    )
    return apis
  }

  it('allows safe APIs only for safe access keys', () => {
    const apis = setupAdapter()
    expect(apis.alertNormal('denied', 'hidden')).toBeUndefined()
    expect(apis.alertNormal('safe', 'visible')).toBe('visible')
  })
})
