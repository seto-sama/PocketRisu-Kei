import type { OpenAIChat } from './index.svelte'
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { resolveRecoverableAuxiliaryGenerations } from './revenant/auxiliary'
import { makeTestChat } from '../storage/__testChat'
import type { RevenantLuaLlmOperation } from './revenant/operations'

interface LuaJob {
  jobId: string
  status: 'generated'
  operationContext: RevenantLuaLlmOperation
  projection?: { content: string }
}

const state = vi.hoisted(() => ({
  db: {} as { characters: { chats?: object[]; [key: string]: unknown }[]; [key: string]: unknown },
  selection: { selId: 0 },
  alertInput: vi.fn(),
  request: vi.fn(async (_options: { revenantOperationContext: RevenantLuaLlmOperation }, _mode?: string) => ({
    type: 'success',
    result: 'client result',
  })),
  image: vi.fn(async () => '{{inlayed::image}}'),
  moduleLorebooks: [] as object[],
  jobs: [] as LuaJob[],
  save: vi.fn(async () => {}),
  consume: vi.fn(async (_id: string) => {}),
}))
vi.mock('../storage/database.svelte', () => ({
  getDatabase: () => state.db,
  getCurrentChat: () => state.db.characters[state.selection.selId].chats[0],
  normalizeChat: (chat: unknown) => chat,
  pocketKeiVer: 'test',
}))
vi.mock('../stores.svelte', () => ({
  DBState: {
    get db() {
      return state.db
    },
  },
  selIdState: state.selection,
  invalidateDisplay: vi.fn(),
  invalidateChatMessageRender: vi.fn(),
  triggerRuntime: { currentTriggerId: null },
}))
vi.mock('../alert.svelte', () => ({ alertInput: state.alertInput }))
vi.mock('../storage/databaseSave.svelte', () => ({ requestImmediateSave: state.save }))
vi.mock('./modules', () => ({
  getModules: () => [],
  getModuleTriggers: () => [],
  getModuleLorebooks: () => state.moduleLorebooks,
}))
vi.mock('./revenant/auxiliary', () => ({
  findRecoverableAuxiliaryGeneration: async (predicate: (job: LuaJob) => boolean) => state.jobs.find(predicate),
  listRecoverableAuxiliaryGenerations: async () => state.jobs,
  resolveRecoverableAuxiliaryGenerations: async (
    options: Parameters<typeof resolveRecoverableAuxiliaryGenerations<RevenantLuaLlmOperation>>[0],
  ) =>
    state.jobs.filter(job => options.isContext(job.operationContext) && options.matchesContext(job.operationContext)),
  consumeRecoverableAuxiliaryGeneration: state.consume,
}))
vi.mock('./revenant/workflow/imageWorkflow', () => ({ generateImageThroughWorkflow: state.image }))
vi.mock('./request/request', () => ({
  requestChatData: state.request,
}))

beforeAll(async () => {
  const jsonLua = await readFile('public/lua/json.lua', 'utf8')
  vi.stubGlobal('fetch', async () => new Response(jsonLua))
})

afterAll(() => vi.unstubAllGlobals())

beforeEach(() => {
  state.db = { characters: [], templateDefaultVariables: '', globalChatVariables: {} }
  state.selection.selId = 0
  state.jobs = []
  state.moduleLorebooks = []
  vi.clearAllMocks()
  state.request.mockResolvedValue({ type: 'success', result: 'client result' })
  state.consume.mockImplementation(async id => {
    state.jobs = state.jobs.filter(job => job.jobId !== id)
  })
})

it('uses the originating character lore and defaults when rendering a simple projection', async () => {
  const { runScripted } = await import('./scriptings')
  const chat = { id: 'origin-chat', message: [], localLore: [{ comment: 'local', content: 'local lore' }] }
  const character = {
    type: 'character',
    chaId: 'origin',
    name: 'Origin',
    chats: [chat],
    defaultVariables: '__settings={"enabled":true}',
    globalLore: [{ comment: 'character', content: 'origin lore' }],
  }
  state.db.characters = [
    { type: 'character', chaId: 'other', globalLore: [{ comment: 'character', content: 'wrong lore' }] },
    character,
  ]
  state.moduleLorebooks = [
    {
      comment: 'module',
      content: 'module lore',
      secondkey: null,
      extentions: { tags: ['a', null, 'b'] },
    },
  ]
  const result = await runScripted(
    `
        listenEdit('editDisplay', function(id, data)
            assert(getState(id, 'settings').enabled)
            local book = getLoreBooks(id, 'module')[1]
            assert(book.secondkey == nil and book.extentions.tags[3] == 'b')
            assert(type(getLoreBooksMain(id, 'module')) == 'string')
            local parts = { data }
            for _, comment in ipairs({ 'module', 'local', 'character' }) do
                table.insert(parts, getLoreBooks(id, comment)[1].content)
            end
            return table.concat(parts, ':')
        end)
    `,
    {
      char: { type: 'simple', chaId: 'origin', customscript: [] } as never,
      chat: chat as never,
      mode: 'editDisplay',
      data: 'display',
    },
  )
  expect(result.res).toBe('display:module lore:local lore:origin lore')
})

it.each(['button', 'manual'])(
  'keeps %s Lua variables, lore and character mutations on the starting chat',
  async mode => {
    const { runLuaInteractionTrigger } = await import('./scriptings')
    const origin = {
      id: 'origin',
      modelBinding: { main: 'primary' },
      message: [],
      localLore: [],
      scriptstate: { $value: 'origin' },
    }
    const other = { id: 'other', message: [], localLore: [], scriptstate: { $value: 'other' } }
    const callback = mode === 'button' ? 'onButtonClick' : 'run'
    const code = `${callback} = async(function(id)
        alertInput(id, 'wait'):await()
        setChatVar(id, 'value', getChatVar(id, 'value') .. '-changed')
        setChatVar(id, 'rendered', cbs('{{getvar::value}}'))
        upsertLocalLoreBook(id, 'local', 'content', {})
        setName(id, 'Updated')
        setChatVar(id, 'context', cbs('{{char}}/{{model}}/{{metadata::modelname}}'))
    end)`
    const character = {
      chaId: 'character',
      type: 'character',
      name: 'Original',
      defaultVariables: '',
      chats: [origin, other],
      triggerscript: [{ comment: 'run', type: 'manual', conditions: [], effect: [{ type: 'triggerlua', code }] }],
    }
    const another = { chaId: 'another', type: 'character', name: 'Another', chats: [other] }
    state.db.characters = [character, another]
    state.db.modelPresets = [{ id: 'primary', name: 'Main', profileSnapshot: { modelId: 'first', schema: [] } }]
    let opened!: () => void
    let resume!: (value: string) => void
    const waiting = new Promise<void>(resolve => {
      opened = resolve
    })
    state.alertInput.mockImplementationOnce(() => {
      opened()
      return new Promise<string>(resolve => {
        resume = resolve
      })
    })
    const run =
      mode === 'button'
        ? runLuaInteractionTrigger('button', character as never, 'run', origin as never)
        : (await import('./triggers')).runTrigger(character as never, 'manual', {
            chat: origin as never,
            manualName: 'run',
          })
    await waiting
    const { setChatPage } = await import('../storage/chatSelection.svelte')
    setChatPage(character, 1)
    state.selection.selId = 1
    resume('done')
    const result = await run
    expect(result.chat.scriptstate.$value).toBe('origin-changed')
    expect(result.chat.localLore).toMatchObject([{ comment: 'local', content: 'content' }])
    expect(origin.scriptstate.$value).toBe('origin-changed')
    expect(result.chat.scriptstate.$rendered).toBe('origin-changed')
    expect(result.chat.scriptstate.$context).toBe('Updated/first/Main')
    expect(other.scriptstate.$value).toBe('other')
    expect(other.localLore).toEqual([])
    expect(character.name).toBe('Updated')
    expect(another.name).toBe('Another')
  },
)

it('passes the form key and grouped field values to Lua', async () => {
  const { runLuaInteractionTrigger } = await import('./scriptings')
  const chat = { id: 'origin', message: [] }
  const character = {
    type: 'character',
    chaId: 'character',
    triggerscript: [
      {
        effect: [
          {
            type: 'triggerlua',
            code: `
            onFormSubmit = async(function(id, key, encoded)
                local meta = json.decode(encoded)
                assert(key == 'settings' and meta.data.choice[2] == 'second')
                setChatVar(id, 'submitted', key .. ':' .. table.concat(meta.data.choice, ','))
                return false
            end)
        `,
          },
        ],
      },
    ],
  }
  const result = await runLuaInteractionTrigger('form', character as never, 'settings', chat as never, {
    data: { choice: ['first', 'second'] },
  })
  expect(result.chat.scriptstate.$submitted).toBe('settings:first,second')
  expect(result.stopSending).toBe(true)
})

it('keeps form submissions separate and recovers their original input and model result', async () => {
  const { runLuaInteractionTrigger, recoverRevenantLuaJobsForChat } = await import('./scriptings')
  const chat = makeTestChat({
    id: 'recover-origin',
    message: [{ role: 'user', data: 'form', chatId: 'anchor' }],
  })
  const code = `onFormSubmit = async(function(id, key, encoded)
        local meta = json.decode(encoded)
        local value = json.encode(meta.data.value)
        local prompt = '[{"role":"user","content":' .. value .. '}]'
        local options = '{"mode":"memory","streaming":false}'
        if getChatVar(id, 'reverseFields') == 'yes' then
            -- A restarted Lua engine may serialize the same tables in another field order.
            prompt = '[{"content":' .. value .. ',"role":"user"}]'
            options = '{"streaming":false,"mode":"memory"}'
        end
        local response = json.decode(axLLMMain(id, prompt, false, options):await())
        assert(response.success)
        setChatVar(id, 'submitted', key .. ':' .. meta.data.value .. ':' .. response.result)
    end)`
  const character = {
    type: 'character',
    chaId: 'recover-character',
    lowLevelAccess: true,
    chats: [chat],
    triggerscript: [{ effect: [{ type: 'triggerlua', code }] }],
  }
  state.db.characters = [character]
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  state.request.mockImplementationOnce(async options => {
    const context = options.revenantOperationContext
    state.jobs.push({
      jobId: 'finished-model',
      status: 'generated',
      operationContext: context,
      projection: { content: 'saved answer' },
    })
    throw new Error('page disconnected')
  })
  try {
    await runLuaInteractionTrigger('form', character as never, 'settings', chat, {
      data: { value: 'first' },
    })
    expect(state.jobs).toHaveLength(1)
    state.request.mockClear()
    state.request.mockImplementationOnce(async options => {
      const context = options.revenantOperationContext
      state.jobs.push({ jobId: 'second-model', status: 'generated', operationContext: context })
      return { type: 'success', result: 'second answer' }
    })
    await runLuaInteractionTrigger('form', character as never, 'settings', chat, {
      data: { value: 'second' },
    })
    expect(state.request).toHaveBeenCalledTimes(1)
    expect(character.chats[0].scriptstate.$submitted).toBe('settings:second:second answer')
    state.request.mockClear()
    state.save.mockClear()
    state.consume.mockClear()
    state.save.mockImplementationOnce(async () => {
      expect(state.consume).not.toHaveBeenCalled()
    })
    character.chats[0].scriptstate.$reverseFields = 'yes'
    const local = state.jobs[0]
    expect(local.operationContext.sessionId).toBeTruthy()
    state.jobs.unshift({
      ...local,
      jobId: 'remote',
      projection: { content: 'remote answer' },
      operationContext: { ...local.operationContext, sessionId: 'another-tab' },
    })
    await expect(recoverRevenantLuaJobsForChat(character as never, character.chats[0])).resolves.toBe(1)
    expect(state.request).not.toHaveBeenCalled()
    expect(character.chats[0].scriptstate.$submitted).toBe('settings:first:saved answer')
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(state.consume).toHaveBeenCalledExactlyOnceWith('finished-model')
  } finally {
    errors.mockRestore()
  }
})

it('runs edit listeners without granting model access or changing saved permissions', async () => {
  const { runLuaEditTrigger } = await import('./scriptings')
  const trigger = {
    lowLevelAccess: true,
    effect: [
      {
        type: 'triggerlua',
        code: `
            listenEdit('editOutput', function(id, value)
                pcall(function() axLLM(id, {{role = 'user', content = 'denied'}}) end)
                return value .. '-edited'
            end)
        `,
      },
    ],
  }
  const character = { type: 'character', lowLevelAccess: true, triggerscript: [trigger], chats: [{ message: [] }] }
  state.db.characters = [character]
  await expect(runLuaEditTrigger(character as never, 'editoutput', 'source')).resolves.toBe('source-edited')
  expect(state.request).not.toHaveBeenCalled()
  expect(trigger.lowLevelAccess).toBe(true)
})

async function editFixture(...codes: string[]) {
  const { runLuaEditTrigger } = await import('./scriptings')
  const chats = [
    { id: 'room', message: [] as { role: string; data: string }[], scriptstate: {} as Record<string, string> },
  ]
  const triggerscript = codes.map(code => ({ effect: [{ type: 'triggerlua', code }] }))
  const char = { type: 'character', chaId: 'edit-owner', triggerscript, chats }
  state.db.characters = [char]
  const edit = (mode: string, value = '') => runLuaEditTrigger(char as never, mode, value)
  const render = (value = '') => edit('editdisplay', value)
  const request = (prompt: unknown[], chat?: (typeof chats)[number]) =>
    runLuaEditTrigger(char as never, 'editRequest', prompt as OpenAIChat[], undefined, chat as never)
  return { chats, edit, render, request }
}

it('edits Lua request tables in the sending chat and preserves empty arrays', async () => {
  const code = `
        listenEdit('editRequest', function(id, prompt, meta)
            assert(type(meta) == 'table' and prompt[1].name == nil)
            table.remove(prompt[2].multimodals, 1)
            prompt[1].content = prompt[1].content .. getChatVar(id, 'suffix')
            table.insert(prompt, { role = 'system', content = getChat(id, 0).data })
            return prompt
        end)
    `
  const { chats, request } = await editFixture(code)
  const target = {
    id: 'background',
    message: [{ role: 'user', data: '첫 메시지' }],
    scriptstate: { $suffix: '-edited' },
  }
  chats.push(target)
  const images = [{ type: 'image', base64: 'a' }]
  const prompt = [
    { role: 'user', content: '안녕', name: null, multimodals: images },
    { role: 'user', content: '', multimodals: images },
  ]
  await expect(request(prompt, target)).resolves.toEqual([
    { role: 'user', content: '안녕-edited', multimodals: images },
    { role: 'user', content: '', multimodals: [] },
    { role: 'system', content: '첫 메시지' },
  ])
})

it('keeps display state within a room and reads the latest chat variables', async () => {
  const { chats, render } = await editFixture(`
        local calls = 0
        listenEdit('editDisplay', function(id, value)
            calls = calls + 1
            return value .. ':' .. calls .. ':' .. getChatVar(id, 'v')
        end)
    `)
  chats[0].scriptstate.$v = 'a'
  await expect(render('x')).resolves.toBe('x:1:a')
  chats[0] = { ...chats[0], scriptstate: { $v: 'b' } }
  await expect(render('z')).resolves.toBe('z:2:b')
  chats[0] = { ...chats[0], id: 'another-room' }
  await expect(render('w')).resolves.toBe('w:1:b')
})

it('serializes edits per mode and keeps request, input and output state separate', async () => {
  const code = `
        local calls = 0
        local function count()
            calls = calls + 1
            return tostring(calls)
        end
        listenEdit('editInput', count)
        listenEdit('editOutput', count)
        listenEdit('editRequest', function(id, prompt)
            prompt[1].content = count()
            return prompt
        end)
    `
  const { edit, request } = await editFixture(code)
  const prompt = [{ role: 'user', content: '' }]
  expect(await Promise.all([edit('editinput'), edit('editInput'), edit('editoutput')])).toEqual(['1', '2', '1'])
  expect((await request(prompt))[0].content).toBe('1')
  expect(await edit('editOutput')).toBe('2')
  expect((await request(prompt))[0].content).toBe('2')
})

it('refreshes trigger bindings and discards state when code or permissions change', async () => {
  const { runScripted } = await import('./scriptings')
  const code = `
        local calls = 0
        function onStart(id)
            calls = calls + 1
            return getChatVar(id, 'key') .. calls
        end
    `
  const chat = { id: 'trigger-room', message: [] } as never
  const char = { type: 'character', chaId: 'trigger-owner' } as never
  const run = async (value: string, source = code, lowLevelAccess = false) =>
    (await runScripted(source, { mode: 'start', char, chat, lowLevelAccess, getVar: () => value })).res
  expect(await run('a')).toBe('a1')
  expect(await run('b')).toBe('b2')
  expect(await run('c', code + ' ')).toBe('c1')
  expect(await run('d', code + ' ', true)).toBe('d1')
})

it('does not replay a button while its image is pending', async () => {
  const { runLuaInteractionTrigger, recoverRevenantLuaJobsForChat } = await import('./scriptings')
  const chat = { id: 'image-room', message: [{ role: 'user', data: 'scene', chatId: 'start' }] }
  const code = `onButtonClick = async(function(id, key)
        addChat(id, 'user', 'pending')
        local response = axLLM(id, {{ role = 'user', content = 'describe' }})
        generateImage(id, response.result, ''):await()
    end)`
  const character = {
    type: 'character',
    chaId: 'artist',
    lowLevelAccess: true,
    chats: [chat],
    triggerscript: [{ effect: [{ type: 'triggerlua', code }] }],
  }
  state.db.characters = [character]
  state.request.mockImplementationOnce(async options => {
    state.jobs.push({
      jobId: 'description',
      status: 'generated',
      operationContext: options.revenantOperationContext,
      projection: { content: 'landscape' },
    })
    return { type: 'success', result: 'landscape' }
  })
  let recovered: number | undefined
  state.image.mockImplementationOnce(async () => {
    recovered = await recoverRevenantLuaJobsForChat(character as never, chat as never)
    return '{{inlayed::image}}'
  })
  await runLuaInteractionTrigger('button', character as never, 'draw', chat as never)
  expect(recovered).toBe(0)
  expect(state.consume).toHaveBeenCalledExactlyOnceWith('description')
  expect(state.request).toHaveBeenCalledTimes(1)
  expect(state.image).toHaveBeenCalledTimes(1)
  expect(chat.message).toHaveLength(2)
})

it.each(['saved', 'unsaved', 'edited', 'appended'])(
  'recovers a button with %s pre-request messages',
  async scenario => {
    const { runLuaInteractionTrigger, recoverRevenantLuaJobsForChat } = await import('./scriptings')
    const chat = { id: 'progress-' + scenario, message: [{ role: 'char', data: 'scene', chatId: 'start' }] }
    const code = `onButtonClick = async(function(id, key)
        local text = getChat(id, 0).data .. '!'
        setChat(id, 0, text)
        addChat(id, 'user', 'working')
        local response = axLLM(id, {{ role = 'user', content = text }})
        assert(response.success)
        setChat(id, 0, text .. response.result)
        removeChat(id, -1)
    end)`
    const character = {
      type: 'character',
      chaId: 'artist',
      lowLevelAccess: true,
      chats: [chat],
      triggerscript: [{ effect: [{ type: 'triggerlua', code }] }],
    }
    state.db.characters = [character]
    let saved = structuredClone(chat)
    state.request.mockImplementationOnce(async options => {
      if (scenario !== 'unsaved') saved = structuredClone(chat)
      state.jobs.push({
        jobId: 'description',
        status: 'generated',
        operationContext: options.revenantOperationContext,
        projection: { content: 'landscape' },
      })
      throw new Error('page disconnected')
    })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await runLuaInteractionTrigger('button', character as never, 'draw', chat as never)
    } finally {
      errors.mockRestore()
    }
    if (scenario === 'edited') saved.message[0].data = 'manual edit'
    if (scenario === 'appended') saved.message.push({ role: 'user', data: 'later', chatId: 'new' })
    character.chats[0] = saved
    const before = structuredClone(saved)
    const recovered = await recoverRevenantLuaJobsForChat(character as never, saved as never)
    expect(state.request).toHaveBeenCalledTimes(1)
    if (scenario === 'edited' || scenario === 'appended') {
      expect(recovered).toBe(0)
      expect(character.chats[0]).toEqual(before)
      expect(state.consume).not.toHaveBeenCalled()
    } else {
      expect(recovered).toBe(1)
      expect(character.chats[0].message.map(message => message.data)).toEqual(['scene!landscape'])
      expect(state.consume).toHaveBeenCalledExactlyOnceWith('description')
    }
  },
)
