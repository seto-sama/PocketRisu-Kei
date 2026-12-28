import { describe, expect, test } from 'vitest'
import type { triggerEffect, triggerEffectV2 } from 'src/ts/process/triggerTypes'
import {
  appendTriggerV2Effect,
  ensureTriggerV2ElseBlocks,
  getTriggerV2BlockRange,
  moveTriggerV2Effect,
  removeTriggerV2Effect,
} from './triggerV2EffectTree'
const effect = (type: string, indent = 0, fields: Record<string, unknown> = {}) =>
  ({
    type,
    indent,
    ...fields,
  }) as triggerEffectV2
const shape = (effects: triggerEffect[]) =>
  effects.map(item => ({
    type: item.type,
    indent: (item as triggerEffectV2).indent,
  }))

describe('Trigger V2 effect tree', () => {
  test('appends block effects with their structural terminator', () => {
    const next = appendTriggerV2Effect([], effect('v2IfAdvanced'))
    expect(shape(next)).toEqual([
      { type: 'v2IfAdvanced', indent: 0 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2Else', indent: 0 },
      { type: 'v2EndIndent', indent: 1 },
    ])
  })

  test('adds a missing else branch once without changing the if body', () => {
    const initial = [effect('v2IfAdvanced', 0), effect('v2SetVar', 1), effect('v2EndIndent', 1)]
    const withElse = ensureTriggerV2ElseBlocks(initial)
    expect(shape(withElse)).toEqual([
      { type: 'v2IfAdvanced', indent: 0 },
      { type: 'v2SetVar', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2Else', indent: 0 },
      { type: 'v2EndIndent', indent: 1 },
    ])
    expect(ensureTriggerV2ElseBlocks(withElse)).toBe(withElse)
  })

  test('removes a control block while preserving and unindenting its bodies', () => {
    const effects = [
      effect('v2IfAdvanced', 0),
      effect('v2SetVar', 1),
      effect('v2EndIndent', 1),
      effect('v2Else', 0),
      effect('v2ConsoleLog', 1),
      effect('v2EndIndent', 1),
      effect('v2StopTrigger', 0),
    ]
    expect(shape(removeTriggerV2Effect(effects, 0))).toEqual([
      { type: 'v2SetVar', indent: 0 },
      { type: 'v2ConsoleLog', indent: 0 },
      { type: 'v2StopTrigger', indent: 0 },
    ])
    expect(shape(effects)).toEqual([
      { type: 'v2IfAdvanced', indent: 0 },
      { type: 'v2SetVar', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2Else', indent: 0 },
      { type: 'v2ConsoleLog', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2StopTrigger', indent: 0 },
    ])
  })

  test('moves an entire conditional including its else branch', () => {
    const effects = [
      effect('v2IfAdvanced', 0),
      effect('v2SetVar', 1),
      effect('v2EndIndent', 1),
      effect('v2Else', 0),
      effect('v2ConsoleLog', 1),
      effect('v2EndIndent', 1),
      effect('v2StopTrigger', 0),
    ]
    expect(getTriggerV2BlockRange(effects, 0)).toEqual({ start: 0, end: 5 })
    expect(shape(moveTriggerV2Effect(effects, 0, effects.length))).toEqual([
      { type: 'v2StopTrigger', indent: 0 },
      { type: 'v2IfAdvanced', indent: 0 },
      { type: 'v2SetVar', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2Else', indent: 0 },
      { type: 'v2ConsoleLog', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
    ])
    expect(shape(effects)).toEqual([
      { type: 'v2IfAdvanced', indent: 0 },
      { type: 'v2SetVar', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2Else', indent: 0 },
      { type: 'v2ConsoleLog', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2StopTrigger', indent: 0 },
    ])
  })

  test('moves a top-level action into an else branch', () => {
    const effects = [
      effect('v2SetVar', 0),
      effect('v2IfAdvanced', 0),
      effect('v2ConsoleLog', 1),
      effect('v2EndIndent', 1),
      effect('v2Else', 0),
      effect('v2EndIndent', 1),
    ]
    expect(shape(moveTriggerV2Effect(effects, 0, 5))).toEqual([
      { type: 'v2IfAdvanced', indent: 0 },
      { type: 'v2ConsoleLog', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
      { type: 'v2Else', indent: 0 },
      { type: 'v2SetVar', indent: 1 },
      { type: 'v2EndIndent', indent: 1 },
    ])
  })
})
