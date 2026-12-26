// @vitest-environment happy-dom
import 'core-js/actual/structured-clone'
import { readFileSync } from 'node:fs'
import { beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { Database } from '../storage/database.svelte'
import { DBState, selectCharacter } from '../stores.svelte'
import { chatCbsParser, loadRapidCBS, risuChatParser } from './cbsParser'
import { rapidCBSParser } from './rcbs'

vi.mock('./rcbs', { spy: true })
vi.mock('@panpka/rapidcbs/rcbs.wasm?url', () => ({
  default: readFileSync('node_modules/@panpka/rapidcbs/dist/rcbs.wasm'),
}))

const createDatabase = () => ({
  characters: [
    {
      type: 'character',
      name: 'Bot',
      chaId: 'c',
      desc: 'desc {{user}}',
      firstMessage: 'hi {{user}}',
      additionalAssets: [['smile', 'path', 'png']],
      globalLore: [{ key: 'char' }],
      defaultVariables: 'fallback=5',
      chats: [
        {
          id: 'chat',
          modules: ['m'],
          bindedPersona: 'p',
          fmIndex: -1,
          note: '',
          localLore: [{ key: 'chat' }],
          scriptstate: { $hp: '7', $empty: '' },
          message: [
            { role: 'user', data: 'one {{char}}', time: 1_760_000_000_000 },
            { role: 'char', data: 'two {{getvar::hp}}' },
          ],
        },
      ],
    },
    { name: 'Open', chaId: 'open', chats: [{ id: 'open', message: [] }] },
  ],
  username: 'User',
  personas: [{ id: 'p', name: 'Local', personaPrompt: 'bound {{char}}' }],
  personaPrompt: 'persona {{char}}',
  mainPrompt: 'main {{char}}',
  promptTemplate: [{ type: 'authornote', defaultText: 'note {{user}}' }],
  globalChatVariables: { toggle_on: '1', empty: '' },
  templateDefaultVariables: '',
  modules: [
    { id: 'm', name: 'Module', namespace: 'ns', assets: [['icon', 'path', 'png']], lorebook: [{ key: 'mod' }] },
  ],
  enabledModules: [],
  maxContext: 4000,
  language: 'en',
})

function render(text: string, useRapidCBS: boolean, openChat: 'target' | 'other' | 'none' = 'target') {
  DBState.db = { ...createDatabase(), useLegacyCBS: !useRapidCBS } as unknown as Database
  const [target, open] = DBState.db.characters
  selectCharacter({ target: 0, other: 1, none: -1 }[openChat])
  const parse = openChat === 'other' ? chatCbsParser(target, target.chats[0]) : risuChatParser
  const output = parse(text, { chatID: 1, runVar: true })
  expect(open.chats[0].scriptstate).toBeUndefined()
  return { output, variables: { ...target.chats[0].scriptstate } }
}

beforeAll(loadRapidCBS)
beforeEach(() => {
  vi.mocked(rapidCBSParser).mockClear()
})

test.each([true, false])('counts an unset variable from 0 with RapidCBS set to %s', useRapidCBS => {
  expect(render('{{addvar::missing::1}}{{Add_Var_::missing::1}}{{getvar::missing}}', useRapidCBS).output).toBe('2')
})

test('reads unset variables as null with both parsers', () => {
  const text = '{{getvar::missing}}|{{getglobalvar::missing}}|{{getvar::empty}}|{{getglobalvar::empty}}'
  expect(render(text, false).output).toBe('null|null||')
  expect(rapidCBSParser).not.toHaveBeenCalled()
  expect(render(text, true).output).toBe('null|null||')
  expect(rapidCBSParser).toHaveBeenCalledOnce()
  expect(render(text, true, 'other').output).toBe('null|null||')
})

test.each([
  '{{char}} {{user}} {{persona}} {{description}} {{mainprompt}} {{authornote}} {{scenario}}|',
  '{{history}}{{history::role}}{{userhistory}}{{previoususerchat}}{{lastmessage}}{{lastmessageid}}',
  '{{lorebook}} {{assetlist}} {{emotionlist}} {{moduleenabled::ns}} {{moduleassetlist::ns}} {{moduleassetlist::x}}',
  '{{role}} {{chatindex}} {{firstmsgindex}} {{messagetime}} {{messageunixtimearray}} {{metadata::version}}',
  '{{getvar::hp}} {{getvar::fallback}} {{getglobalvar::toggle_on}}',
  '{{setvar::hp::3}}{{setdefaultvar::mp::3}}{{getvar::hp}}{{? $hp + $mp * 2}}',
  '{{#each [1,2,3] as n}}{{setvar::hp::{{slot::n}}}}{{getvar::hp}},{{/each}}{{#when::toggle::on}}on{{:else}}off{{/when}}',
  '{{#when::1}}{{setvar::hp::1}}{{:else}}{{setvar::hp::2}}{{/when}}{{#when::0}}{{setvar::hp::3}}{{/when}}{{getvar::hp}}',
  '{{#func f}}{{setvar::hp::{{arg::1}}}}{{/func}}{{#if 0}}{{call::f::1}}{{/if}}{{#pure}}{{call::f::2}}{{/pure}}{{getvar::hp}}',
  '{{date::YYYY-MM-DD::1700000000000}} {{element::[1,[2]]::0}} {{element::[1,[2]]::1}}',
])('matches the built-in parser for %s', text => {
  const expected = render(text, false)
  expect(render(text, true)).toEqual(expected)
  expect(render(text, false, 'other')).toEqual(expected)
  expect(render(text, true, 'other')).toEqual(expected)
  expect(rapidCBSParser).toHaveBeenCalledTimes(2)
})

test('leaves Kei-only commands to the built-in parser', () => {
  expect(render('{{risu}}', true).output).toContain('/logo_512.png')
  expect(render('{{codeblock::js::a<b}}', true).output).toBe(render('{{codeblock::js::a<b}}', false).output)
  expect(rapidCBSParser).not.toHaveBeenCalled()
})

test('stops runaway recursion with either parser', () => {
  const text = '{{#func f}}{{call::f}}{{/func}}{{call::f}}'
  expect(render(text, true).output).toBe('ERROR: Call stack limit reached')
  expect(render(text, false).output).toBe('ERROR: Call stack limit reached')
})

test('keeps rendering without a selected character', () => {
  expect(render('{{setvar::hp::1}}{{user}}', true, 'none').output).toBe('{{setvar::hp::1}}User')
  expect(rapidCBSParser).not.toHaveBeenCalled()
})
