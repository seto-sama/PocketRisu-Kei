import { beforeEach, expect, it } from 'vitest'
import type { Chat, character } from '../storage/database.svelte'
import type { triggerEffectV2, triggerscript } from './triggerTypes'
import { hasTriggerForMode, runTrigger } from './triggers'
import { DBState, triggerRuntime } from '../stores.svelte'

function setup(type: triggerscript['type'], effect: triggerEffectV2[]) {
  const chat = { id: 'room', message: [], scriptstate: {} } as unknown as Chat
  const character = {
    chaId: 'char',
    chats: [chat],
    defaultVariables: '',
    triggerscript: [{ comment: '', type, conditions: [], effect }],
  } as unknown as character
  DBState.db = { characters: [character], templateDefaultVariables: '', globalChatVariables: {} } as never
  return { chat, character }
}

beforeEach(() => {
  triggerRuntime.currentTriggerId = null
})

it('edits request prompts and rejects unknown roles', async () => {
  const { chat, character } = setup('request', [
    { type: 'v2GetRequestState', index: '1', indexType: 'value', outputVar: 'text', indent: 0 },
    { type: 'v2SetRequestState', index: '0', indexType: 'value', value: 'text', valueType: 'var', indent: 0 },
    {
      type: 'v2SetRequestStateRole',
      index: '0',
      indexType: 'value',
      value: 'system',
      valueType: 'value',
      indent: 0,
    },
    { type: 'v2SetRequestStateRole', index: '1', indexType: 'value', value: 'tool', valueType: 'value', indent: 0 },
    { type: 'v2GetRequestStateLength', outputVar: 'count', indent: 0 },
  ])
  const tempVars: Record<string, string> = {}
  const result = await runTrigger(character, 'request', {
    chat,
    displayMode: true,
    tempVars,
    displayData: JSON.stringify([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
    ]),
  })
  expect(JSON.parse(result.displayData)).toEqual([
    { role: 'system', content: 'second' },
    { role: 'assistant', content: 'second' },
  ])
  expect(tempVars).toEqual({ text: 'second', count: '2' })
})

it('keeps assignments to an outer local variable out of chat state', async () => {
  const { chat, character } = setup('output', [
    { type: 'v2DeclareLocalVar', var: 'sum', value: '1', valueType: 'value', indent: 0 },
    {
      type: 'v2IfAdvanced',
      source: 'sum',
      sourceType: 'var',
      target: '1',
      targetType: 'value',
      condition: '=',
      indent: 0,
    },
    { type: 'v2SetVar', var: 'sum', value: '2', valueType: 'value', operator: '+=', indent: 1 },
    { type: 'v2EndIndent', indent: 1 },
    { type: 'v2SetVar', var: 'saved', value: 'sum', valueType: 'var', operator: '=', indent: 0 },
  ])
  await runTrigger(character, 'output', { chat })
  expect(chat.scriptstate).toEqual({ $saved: '3' })
})

it('restores the trigger id when a display-only effect aborts an ordinary run', async () => {
  const { chat, character } = setup('output', [
    { type: 'v2GetDisplayState', outputVar: 'display', indent: 0 },
    { type: 'v2SetVar', var: 'after', value: 'yes', valueType: 'value', operator: '=', indent: 0 },
  ])
  triggerRuntime.currentTriggerId = 'outer'
  await expect(runTrigger(character, 'output', { chat, triggerId: 'inner' })).resolves.toBeUndefined()
  expect(triggerRuntime.currentTriggerId).toBe('outer')
  expect(chat.scriptstate).toEqual({})
})

it('returns nothing when no trigger runs in the requested mode, but always runs Lua triggers', async () => {
  const { chat, character } = setup('output', [])
  expect(await runTrigger(character, 'start', { chat })).toBeNull()
  expect(hasTriggerForMode(character, chat, 'request')).toBe(false)
  character.triggerscript[0].effect = [{ type: 'triggerlua', code: '' }]
  expect(hasTriggerForMode(character, chat, 'request')).toBe(true)
})
