// @vitest-environment happy-dom
import 'core-js/actual/structured-clone'
import { flushSync } from 'svelte'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { alertState } from '../alert.svelte'
import { createBlankChar } from '../blankCharacter'
import { createTestModelPreset, createTestProfileSnapshot } from '../preset/adapter/__testFixtures'
import { makeTestChat } from '../storage/__testChat'
import { startPromptPresetSync } from '../storage/chatPromptState.svelte'
import { discardAllChatWorkingCopies, isChatWorkingCopyDirty } from '../storage/chatWorkingCopy'
import type { character, Chat, Database } from '../storage/database.svelte'
import { applyDatabaseDefaults } from '../storage/databaseDefaults'
import { DBState, selectCharacter } from '../stores.svelte'
import { previewFormated, sendChat, type OpenAIChat } from './index.svelte'
import { summarize } from './memory/hypav3Summarize'
import type { requestDataArgument } from './request/request'
import type { RevenantChatWorkflowContext } from './revenant'
import type { triggerEffect } from './triggerTypes'

const { encode, begin, request, getWorkflow, finishWorkflow } = vi.hoisted(() => ({
  getWorkflow: vi.fn(),
  finishWorkflow: vi.fn(async (_id: string, _status: string) => {}),
  encode: vi.fn(async (text: string, _tokenizer: string) => new Uint32Array(text.length)),
  begin: vi.fn(async (_arg: { context: RevenantChatWorkflowContext }): Promise<unknown> => {
    throw new Error('stop before the request')
  }),
  request: vi.fn(async (_arg: Partial<requestDataArgument> & { formated: OpenAIChat[] }) => ({
    type: 'success',
    result: 'summary',
  })),
}))
vi.mock('../tokenizerCore', () => ({ createTokenEncoder: () => encode }))
vi.mock('./revenant/workflow', async importOriginal => ({
  ...(await importOriginal<typeof import('./revenant/workflow')>()),
  beginRevenantWorkflow: begin,
  getRevenantWorkflow: getWorkflow,
  finishRevenantWorkflow: finishWorkflow,
}))
vi.mock('../storage/chatStorage', async importOriginal => ({
  ...(await importOriginal<typeof import('../storage/chatStorage')>()),
  prepareGenerationCommit: async (_id: string, chat: Chat) => ({ chat, changes: [] }),
}))
vi.mock('./request/request', () => ({ requestChatData: request }))

const generationTarget = { characterId: 'alpha', roomId: 'source' }
const history = { type: 'chat', rangeStart: 0, rangeEnd: 'end' } as const
const setMood: triggerEffect = {
  type: 'v2SetVar',
  operator: '=',
  var: 'mood',
  value: 'bright',
  valueType: 'value',
  indent: 0,
}
let db: Database
let alpha: character
let chat: Chat

beforeEach(() => {
  vi.clearAllMocks()
  discardAllChatWorkingCopies()
  const preset = createTestModelPreset({
    tokenizerOverride: 'gemma',
    profileSnapshot: createTestProfileSnapshot({ adapterKind: 'echo', auth: { kind: 'none', fields: [] } }),
  })
  const source = makeTestChat({ id: 'source', modelBinding: { main: preset.id, aux: {} }, bindedPersona: 'ann' })
  DBState.db = {
    modelPresets: [preset],
    personas: [
      { id: 'other', name: 'Bob', personaPrompt: '', icon: '' },
      { id: 'ann', name: 'Ann', personaPrompt: 'persona of {{user}}', icon: '' },
    ],
    characters: [
      { ...createBlankChar(), chaId: 'alpha', name: 'alpha', firstMessage: 'greeting', chats: [source] },
      createBlankChar(),
    ],
  } as Database
  db = DBState.db
  applyDatabaseDefaults(db)
  db.promptTemplate = [history]
  alpha = db.characters[0]
  chat = alpha.chats[0]
  selectCharacter(1)
})

function onStart(...effect: triggerEffect[]) {
  alpha.triggerscript = [{ comment: '', type: 'start', conditions: [], effect }]
}

async function preview() {
  expect(await sendChat(-1, { preview: true, generationTarget })).toBe(true)
  return previewFormated.flatMap(message => message.content.split(/\n+/))
}

it('renders the sending chat before and after its start trigger', async () => {
  const mood = '{{getvar::mood}}'
  alpha.desc = 'desc {{char}} ' + mood
  alpha.firstMessage = 'greeting ' + mood
  alpha.globalLore = ['lore ' + mood, '@@depth 1\ndeep ' + mood].map(content => ({
    key: '',
    secondkey: '',
    insertorder: 100,
    comment: '',
    content,
    mode: 'normal',
    alwaysActive: true,
    selective: false,
  }))
  db.modules = [
    {
      id: 'mod',
      name: 'mod',
      description: '',
      regex: [
        { comment: '', type: 'editprocess', in: 'word', out: mood + ' word' },
        { comment: '', type: 'editprocess', in: 'greeting \\{.+', out: '@@repeat_back end_nl' },
      ],
    },
  ]
  chat.modules = ['mod']
  chat.note = 'note ' + mood
  chat.message = [
    { role: 'user', data: '{{setvar::mood::calm}}one' },
    { role: 'char', data: 'word ' + mood },
  ]
  onStart(setMood, {
    type: 'v2SystemPrompt',
    location: 'historyend',
    value: 'trigger ' + mood,
    valueType: 'value',
    indent: 0,
  })
  db.promptTemplate = [
    { type: 'persona' },
    { type: 'description' },
    { type: 'lorebook' },
    { type: 'plain', type2: 'normal', role: 'system', text: 'main {{user}} ' + mood },
    { type: 'chatML', text: '<|im_start|>system\nchatml ' + mood + '<|im_end|>' },
    { type: 'authornote' },
    history,
  ]
  expect(await preview()).toEqual([
    'persona of Ann',
    'desc alpha calm',
    'lore calm',
    'main Ann bright',
    'chatml bright',
    'note calm',
    'greeting calm',
    'deep bright',
    'one',
    'greeting bright',
    'bright word calm',
    'greeting bright',
    'trigger bright',
  ])
  expect(new Set(encode.mock.calls.map(([, tokenizer]) => tokenizer))).toEqual(new Set(['gemma']))
})

it('keeps the sending preset during a switch and subsequent background generation', async () => {
  const [base] = db.botPresets
  db.botPresets = ['one', 'two'].map(id => ({
    ...base,
    id,
    name: id,
    customPromptTemplateToggle: 'mode=Mode',
    templateDefaultVariables: 'fallback=' + id,
    regex: [{ comment: '', type: 'editprocess', in: 'greeting', out: id + ' greeting' }],
    promptTemplate: [
      {
        type: 'plain',
        type2: 'normal',
        role: 'system',
        text: id + ' {{getglobalvar::toggle_mode}} {{getvar::fallback}}',
      },
      { type: 'authornote', defaultText: 'note ' + id },
      history,
    ],
  }))
  chat.bindedBotPreset = 'one'
  db.characters[1].chats[0].bindedBotPreset = 'two'
  selectCharacter(0)
  onTestFinished(startPromptPresetSync())
  flushSync()
  db.globalChatVariables.toggle_mode = 'changed'
  flushSync()
  const pending = preview()
  selectCharacter(1)
  flushSync()
  db.globalChatVariables.toggle_mode = 'other'
  expect(await pending).toEqual(['one changed one', 'note one', 'one greeting'])
  expect(db.activePromptPresetId).toBe('two')
  await sendChat(-1, { generationTarget })
  expect(begin.mock.lastCall![0].context.postprocess.database).toMatchObject({
    presetRegex: [{ out: 'one greeting' }],
    templateDefaultVariables: 'fallback=one',
    globalChatVariables: { toggle_mode: 'changed' },
  })
})

it('applies trigger edits by chat id after insertion', async () => {
  onStart(setMood)
  const pending = preview()
  alpha.chats.unshift(makeTestChat({ id: 'added' }))
  await pending
  expect(alpha.chats.map(room => room.scriptstate?.$mood)).toEqual([undefined, 'bright'])
})

it('stops if the sending chat disappears', async () => {
  onStart(setMood)
  const pending = sendChat(-1, { preview: true, generationTarget })
  alpha.chats = [makeTestChat({ id: 'other' })]
  expect(await pending).toBe(false)
  expect(alpha.chats[0].id).toBe('other')
})

it('shares messages and variables between commands and the trigger', async () => {
  onStart(
    setMood,
    { type: 'v2Impersonate', role: 'user', value: 'from trigger', valueType: 'value', indent: 0 },
    { type: 'v2Command', value: '/setvar key=command {{getvar::mood}}', valueType: 'value', indent: 0 },
    { type: 'v2Command', value: '/send from command', valueType: 'value', indent: 0 },
    { type: 'v2SetVar', operator: '=', var: 'copy', value: 'command', valueType: 'var', indent: 0 },
  )
  expect(await preview()).toEqual(['greeting', 'from trigger', 'from command'])
  expect(alpha.chats[0].scriptstate).toMatchObject({ $mood: 'bright', $command: 'bright', $copy: 'bright' })
})

it('retains tool edits while a trigger waits for a model', async () => {
  alpha.lowLevelAccess = true
  onStart(setMood, {
    type: 'v2RunLLM',
    value: 'text',
    valueType: 'value',
    model: 'model',
    outputVar: 'reply',
    indent: 0,
  })
  request.mockImplementationOnce(async () => {
    alpha.chats[0].scriptstate.$tool = 'written'
    return { type: 'success', result: 'reply' }
  })
  await preview()
  expect(alpha.chats[0].scriptstate).toMatchObject({ $mood: 'bright', $tool: 'written', $reply: 'reply' })
})

it('saves trigger edits even when the trigger stops the send', async () => {
  onStart(setMood, { type: 'v2StopPromptSending', indent: 0 })
  expect(await sendChat(-1, { generationTarget })).toBe(false)
  expect(isChatWorkingCopyDirty(alpha.chaId, chat.id)).toBe(true)
})

it('summarizes with the sending persona and variables', async () => {
  db.hypaV3Presets[0].settings.summarizationPrompt = '<|im_start|>system\n{{user}} {{char}} {{getvar::mood}}<|im_end|>'
  chat.scriptstate = { $mood: 'calm' }
  await summarize([{ role: 'user', content: 'text' }], false, { target: { character: alpha, chat } })
  expect(request.mock.lastCall![0].formated).toMatchObject([{ role: 'system', content: 'Ann alpha calm' }])
})

function respondThroughWorkflow() {
  vi.stubGlobal('fetch', async () => Response.json({}, { status: 404 }))
  onTestFinished(() => void vi.unstubAllGlobals())
  begin.mockResolvedValueOnce({ workflowId: 'workflow', steps: [] })
  request.mockImplementationOnce(async arg => {
    arg.onRevenantJobCreated('job', 1)
    return { type: 'success', result: 'reply' }
  })
}

it('ends the workflow when the server cannot decode a reply the request already returned', async () => {
  respondThroughWorkflow()
  getWorkflow.mockImplementation(async () => ({
    status: finishWorkflow.mock.calls.length ? 'failed' : 'active',
    steps: [{ key: 'model.main', status: 'failed', metadata: { error: 'undecodable' } }],
  }))
  expect(await sendChat(-1, { generationTarget })).toBe(false)
  expect(finishWorkflow).toHaveBeenCalledExactlyOnceWith('workflow', 'failed')
  expect(alertState.current).toMatchObject({ type: 'error', msg: 'undecodable' })
})

it('shows the error of the step that failed the workflow', async () => {
  respondThroughWorkflow()
  getWorkflow.mockResolvedValue({
    status: 'failed',
    steps: [
      { key: 'model.main', status: 'failed' },
      { key: 'trigger.output', status: 'failed', metadata: { error: 'trigger exploded' } },
    ],
  })
  expect(await sendChat(-1, { generationTarget })).toBe(false)
  expect(alertState.current).toMatchObject({ type: 'error', msg: 'trigger exploded' })
})
