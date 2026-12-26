import type { Database } from './storage/database.svelte'
import { describe, expect, it, vi } from 'vitest'
import { defaultCBSRegisterArg, registerCBSMatchers, type RegisterCallback } from './cbs'
import { parseCbs } from './parser/cbsCore'
import { calculateExpression } from './process/calculate'

it('observes writes on the next iteration and stops at the first active return', () => {
  const writes = ['0']
  const env = {
    ...defaultCBSRegisterArg,
    matchers: new Map<string, RegisterCallback>(),
    getSelectedCharacter: () => undefined,
    getChatVar: () => writes.at(-1),
    setChatVar: (_key: string, value: string) => writes.push(value),
    calcString: calculateExpression,
  }
  registerCBSMatchers(env.matchers, env)
  const add = '{{setvar::v::{{? {{getvar::v}}+{{slot::x}}}}}}'
  const stop = '{{#if {{? {{getvar::v}}>2}}}}{{return::{{getvar::v}}}}{{/}}'
  const arg = { db: {} as Database, runVar: true }
  expect(parseCbs(`{{#each [2,3,4] as x}}${add}${stop}{{/}}end`, arg, env)).toBe('5')
  expect(writes).toEqual(['0', '2', '5'])
})

it('reuses serialization across aliases only while the evaluated arguments match', () => {
  const matchers = new Map<string, RegisterCallback>()
  const makeArray = vi.fn(defaultCBSRegisterArg.makeArray)
  const getGlobalChatVar = vi.fn().mockReturnValueOnce('a').mockReturnValueOnce('b')
  const env = {
    ...defaultCBSRegisterArg,
    matchers,
    makeArray,
    getGlobalChatVar,
    getSelectedCharacter: () => undefined,
  }
  registerCBSMatchers(matchers, env)
  const tag = '{{array::{{getglobalvar::key}}}}'
  expect(parseCbs(tag + '{{makearray::a}}' + tag, { db: {} as Database }, env)).toBe('["a"]["a"]["b"]')
  expect(makeArray).toHaveBeenCalledTimes(2)
})

describe('metadata CBS', () => {
  const context = { db: {} as Database, chatID: 0, chara: '', output: '', rmVar: false, cbsConditions: {} }
  it('reads chat macros from the room selected by the calling runtime', () => {
    const character = { chats: [{ message: [{ data: 'First room' }] }, { message: [{ data: 'Selected room' }] }] }
    const matchers = new Map<string, RegisterCallback>()
    registerCBSMatchers(matchers, {
      ...defaultCBSRegisterArg,
      getDatabase: () => ({ characters: [character] }) as Database,
      getChatPage: () => 1,
    })
    expect(matchers.get('lastmessage')!('', context, [], null)).toBe('Selected room')
  })
})
