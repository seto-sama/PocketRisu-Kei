import { describe, expect, test } from 'vitest'
import { describePluginStorageValue } from './pluginStorageDisplay'

describe('plugin storage value display', () => {
  test('keeps ordinary JSON and local strings editable', () => {
    expect(describePluginStorageValue({ text: 'value', count: 2 })).toMatchObject({
      str: '{"text":"value","count":2}',
      type: 'object',
      jsonEditable: true,
      binarySize: false,
    })
    expect(describePluginStorageValue('plain text')).toMatchObject({
      str: 'plain text',
      type: 'string',
      jsonEditable: true,
    })
    expect(describePluginStorageValue(null)).toMatchObject({
      str: 'null',
      type: 'null',
      jsonEditable: true,
    })
    const jsonString = '{ "id": 9007199254740993, "enabled": true }\n'
    expect(describePluginStorageValue(jsonString)).toMatchObject({
      str: jsonString,
      type: 'string',
      jsonEditable: true,
    })
  })

  test('keeps values that JSON would change read-only', () => {
    const shared = { value: 1 }
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    for (const value of [
      new Map(),
      { value: undefined },
      { value: 1n },
      { value: NaN },
      { value: -0 },
      { first: shared, second: shared },
      cycle,
      new Array(2),
    ]) {
      expect(describePluginStorageValue(value).jsonEditable).toBe(false)
    }
  })
})
