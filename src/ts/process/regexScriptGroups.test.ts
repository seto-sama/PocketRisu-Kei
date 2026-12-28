import { describe, expect, test } from 'vitest'
import type { customscript } from '../storage/database.svelte'
import {
  groupRegexScripts,
  removeRegexScriptGroup,
  reorderRegexScriptGroups,
  setRegexScriptTypes,
  syncRegexScriptGroup,
  toggleRegexScriptType,
} from './regexScriptGroups'

function script(type: string, overrides: Partial<customscript> = {}): customscript {
  return {
    comment: 'shared',
    in: 'target',
    out: 'replacement',
    type,
    flag: 'gi',
    ableFlag: true,
    ...overrides,
  }
}

describe('regex script type groups', () => {
  test('groups matching records with different active types', () => {
    const input = script('editinput')
    const output = script('editoutput')
    const groups = groupRegexScripts([input, output])
    expect(groups).toHaveLength(1)
    expect(groups[0].scripts).toEqual([input, output])
  })

  test('ignores retained flag values while FLAGS is disabled', () => {
    const input = script('editinput', {
      ableFlag: false,
      flag: 'g',
    })
    const output = script('editoutput', {
      ableFlag: undefined,
      flag: 'ims',
    })
    expect(groupRegexScripts([input, output])).toHaveLength(1)
  })

  test('adds a type as another upstream-compatible single-type record', () => {
    const original = script('editinput')
    const result = toggleRegexScriptType([original], groupRegexScripts([original])[0], 'editdisplay')
    expect(result).toEqual([original, { ...original, type: 'editdisplay' }])
  })

  test('changes several types at once around the first record', () => {
    const [input, output] = [script('editinput'), script('editoutput')]
    const other = script('editinput', { comment: 'other' })
    const set = (scripts: customscript[], types: string[]) =>
      setRegexScriptTypes(scripts, groupRegexScripts(scripts)[0], types)
    const changed = set([input, output, other], ['editoutput', 'editdisplay'])
    expect(changed.map(item => item.type)).toEqual(['editdisplay', 'editoutput', 'editinput'])
    expect(changed.every((item, i) => item === [input, output, other][i])).toBe(true)
    expect(set(changed, ['disabled']).map(item => item.type)).toEqual(['disabled', 'editinput'])
  })

  test('keeps shared fields synchronized across type records', () => {
    const input = script('editinput')
    const output = script('editoutput')
    const group = groupRegexScripts([input, output])[0]
    input.comment = 'renamed'
    input.out = 'new replacement'
    syncRegexScriptGroup(group)
    expect(output).toEqual({ ...input, type: 'editoutput' })
  })

  test('removes and reorders whole logical groups', () => {
    const firstInput = script('editinput', { comment: 'first' })
    const secondInput = script('editinput', { comment: 'second' })
    const firstOutput = script('editoutput', { comment: 'first' })
    const scripts = [firstInput, secondInput, firstOutput]
    const groups = groupRegexScripts(scripts)
    expect(removeRegexScriptGroup(scripts, groups[0])).toEqual([secondInput])
    expect(reorderRegexScriptGroups(groups, [1, 0])).toEqual([secondInput, firstInput, firstOutput])
  })
})
