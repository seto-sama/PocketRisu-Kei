// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { executeRevenantLua } from './luaExecutor.js'

function recipe(backend = 'http') {
  return {
    providerBackend: backend,
    modelPreset: { id: 'preset-1' },
    character: { name: 'Alice', lowLevelAccess: true },
    database: { username: 'Bob', globalChatVariables: {} },
    modules: [],
    chat: { id: 'room-1', message: [{ role: 'char', data: 'old' }] },
  }
}

describe('revenant headless Lua executor', () => {
  it.each([
    { name: 'missing states', scriptstate: {} },
    { name: 'empty stack', scriptstate: { $__stack: '' } },
    { name: 'empty hidden entries', scriptstate: { $__stack: '[]', $__hidden: '' } },
  ])('initializes and saves $name during output processing', async ({ scriptstate }) => {
    const input = recipe()
    const code = `
            function onOutput(id)
                local stack = getState(id, 'stack') or {}
                local hidden = getState(id, 'hidden') or {}
                table.insert(stack, { chatIndex = getChatLength(id) - 1 })
                setState(id, 'stack', stack)
                setState(id, 'hidden', hidden)
            end
        `
    const first = await executeRevenantLua({
      code,
      mode: 'output',
      recipe: input,
      chat: { ...input.chat, scriptstate },
    })
    expect(first.status).toBe('completed')
    expect(JSON.parse(first.chat.scriptstate.$__stack)).toEqual([{ chatIndex: 0 }])
    const second = await executeRevenantLua({ code, mode: 'output', recipe: input, chat: first.chat })
    expect(JSON.parse(second.chat.scriptstate.$__stack)).toEqual([{ chatIndex: 0 }, { chatIndex: 0 }])
    expect(second.chat.scriptstate.$__hidden).toBe(first.chat.scriptstate.$__hidden)
  })

  it('preserves JSON state values and reports malformed stored JSON', async () => {
    const result = await executeRevenantLua({
      code: `
                function onOutput(id)
                    setState(id, 'text', '')
                    setState(id, 'enabled', false)
                    setState(id, 'count', 0)
                    assert(getState(id, 'text') == '')
                    assert(getState(id, 'enabled') == false)
                    assert(getState(id, 'count') == 0)
                    setChatVar(id, '__broken', '{')
                end
            `,
      mode: 'output',
      recipe: recipe(),
    })
    await expect(
      executeRevenantLua({
        code: "function onOutput(id) getState(id, 'broken') end",
        mode: 'output',
        recipe: recipe(),
        chat: result.chat,
      }),
    ).rejects.toThrow()
  })
  it('offers the lightweight chat reads and the changed-only setters', async () => {
    const input = recipe()
    const result = await executeRevenantLua({
      code: `
                function onOutput(id)
                    local recent = getRecentChats(id, 2)
                    assert(#recent == 2 and recent[1].data == 'b' and recent[2].role == 'char')
                    assert(#getRecentChats(id, 0) == 0 and #getRecentChats(id, 9) == 3)
                    assert(getChatData(id, -1) == 'c' and getChatRole(id, 1) == 'user')
                    assert(getChatData(id, 9) == '' and getChatRole(id, 9) == '')
                    assert(setStateChanged(id, 'mood', 'calm') == true)
                    assert(setStateChanged(id, 'mood', 'calm') == nil)
                    assert(setChatVarChanged(id, 'turn', '1') == true)
                end
            `,
      mode: 'output',
      recipe: input,
      chat: { ...input.chat, message: ['a', 'b', 'c'].map((data, i) => ({ role: i === 1 ? 'user' : 'char', data })) },
    })
    expect(result.status).toBe('completed')
    expect(result.chat.scriptstate).toMatchObject({ $__mood: '"calm"', $turn: '1' })
  })

  it('reads unset variables, nil clears, persona and sleep as upstream Lua does', async () => {
    const input = recipe()
    input.character.defaultVariables = 'day=1'
    input.database.personas = [
      { id: 'global', name: 'Global', personaPrompt: 'global prompt' },
      { id: 'bound', name: 'Bound', personaPrompt: 'bound prompt' },
    ]
    input.database.showPersonaInSidebar = true
    const result = await executeRevenantLua({
      code: `
                onOutput = async(function(id)
                    assert(getChatVar(id, 'missing') == 'null' and getGlobalVar(id, 'missing') == 'null')
                    assert(cbs('{{getvar::missing}}') == 'null')
                    setChatVar(id, 'day', '5')
                    setChatVar(id, 'day', nil)
                    assert(getChatVar(id, 'day') == '1')
                    assert(getPersonaName(id) == 'Bound' and getPersonaDescription(id) == 'bound prompt')
                    assert(sleep(id, 1):await() == true)
                end)
            `,
      mode: 'output',
      recipe: input,
      chat: { ...input.chat, bindedPersona: 'bound' },
    })
    expect(result.status).toBe('completed')
    // Unbound chats use the live username, not a possibly stale saved persona entry.
    const unbound = await executeRevenantLua({
      code: "function onOutput(id) assert(getPersonaName(id) == 'Bob') end",
      mode: 'output',
      recipe: input,
    })
    expect(unbound.status).toBe('completed')
  })

  it('uses the shared mode dispatcher for input, start, and button callbacks', async () => {
    const code = `
            function onInput(id) setChatVar(id, 'mode', 'input') end
            function onStart(id) setChatVar(id, 'mode', 'start') end
            function onButtonClick(id, value) setChatVar(id, 'mode', value) end
        `
    const input = await executeRevenantLua({
      code,
      mode: 'input',
      data: '',
      recipe: recipe(),
      chat: recipe().chat,
    })
    const start = await executeRevenantLua({
      code,
      mode: 'start',
      data: '',
      recipe: recipe(),
      chat: recipe().chat,
    })
    const button = await executeRevenantLua({
      code,
      mode: 'onButtonClick',
      data: 'button',
      recipe: recipe(),
      chat: recipe().chat,
    })
    expect(input.chat.scriptstate).toEqual({ $mode: 'input' })
    expect(start.chat.scriptstate).toEqual({ $mode: 'start' })
    expect(button.chat.scriptstate).toEqual({ $mode: 'button' })
  })

  it('forwards alertInput defaults through the replayable client action', async () => {
    const code = `onOutput = async(function(id)
            local value = alertInput(id, 'Preset name', 'Existing name')
            setChatVar(id, 'input', value)
        end)`
    const waiting = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: recipe(),
      chat: recipe().chat,
    })
    expect(waiting.action).toMatchObject({
      kind: 'ui.input',
      payload: { message: 'Preset name', defaultValue: 'Existing name' },
    })
    const replayed = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: recipe(),
      chat: recipe().chat,
      responses: { [waiting.action.actionId]: 'Typed name' },
    })
    expect(replayed.status).toBe('completed')
    expect(replayed.chat.scriptstate.$input).toBe('Typed name')
  })

  it('runs editOutput and output triggers once against an isolated chat', async () => {
    const code = `
            listenEdit('editOutput', function(id, value, meta) return value .. '-edited' end)
            function onOutput(id)
                setChatVar(id, 'mood', 'happy')
                setDescription(id, 'updated description')
                addChat(id, 'char', 'triggered')
            end
        `
    const edited = await executeRevenantLua({
      code,
      mode: 'editOutput',
      data: 'answer',
      recipe: recipe(),
      chat: recipe().chat,
    })
    expect(edited).toMatchObject({ status: 'completed', data: 'answer-edited' })
    const triggered = await executeRevenantLua({
      code,
      mode: 'output',
      data: edited.data,
      recipe: recipe(),
      chat: edited.chat,
    })
    expect(triggered.chat.scriptstate).toEqual({ $mood: 'happy' })
    expect(triggered.chat.message.at(-1)).toMatchObject({ role: 'char', data: 'triggered' })
    expect(triggered.mutations).toEqual({
      character: { desc: 'updated description' },
    })
  })

  it('replays provider and similarity results as Lua tables without JS constructors', async () => {
    const code = `
            onOutput = async(function(id)
                local result = simpleLLM(id, 'dynamic prompt'):await()
                assert(type(result) == 'table')
                assert(result.constructor == nil)
                assert(result.success == true)
                setChatVar(id, 'result', result.result)
                local scores = similarity(id, 'query', {'first', 'second'}):await()
                assert(type(scores) == 'table' and scores.constructor == nil)
                local names = {}
                for _, score in ipairs(scores) do
                    assert(type(score) == 'table' and score.constructor == nil)
                    table.insert(names, score[1])
                end
                setChatVar(id, 'ranked', table.concat(names, ','))
            end)
        `
    const waiting = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: recipe('plugin'),
      chat: recipe().chat,
    })
    expect(waiting).toMatchObject({
      status: 'waiting_client',
      action: {
        actionId: 'lua.provider.simplellm:0',
        kind: 'provider.simplellm',
        payload: { backend: 'plugin', prompt: 'dynamic prompt' },
      },
    })
    const completed = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: recipe('plugin'),
      chat: recipe().chat,
      responses: {
        'lua.provider.simplellm:0': { success: true, result: 'client result' },
        'lua.utility.similarity-list:1': [
          ['second', 0.9],
          ['first', 0.4],
        ],
      },
    })
    expect(completed.status).toBe('completed')
    expect(completed.chat.scriptstate).toEqual({ $result: 'client result', $ranked: 'second,first' })
  })

  it('selects each snapshotted auxiliary provider mode from a real Lua axLLM call', async () => {
    const modes = ['memory', 'submodel', 'translate'] as const
    const input = recipe('plugin') as any
    input.auxProviders = Object.fromEntries(
      modes.map(mode => [
        mode,
        {
          backend: 'plugin',
          modelPreset: { id: `${mode}-preset` },
        },
      ]),
    )
    for (const mode of modes) {
      const waiting = await executeRevenantLua({
        code: `
                    onOutput = async(function(id)
                        axLLM(id, {{ role = 'user', content = 'judge' }}, false, { mode = '${mode}' })
                    end)
                `,
        mode: 'output',
        data: '',
        recipe: input,
        chat: input.chat,
      })
      expect(waiting.action).toMatchObject({
        kind: 'provider.axllm',
        payload: {
          backend: 'plugin',
          modelPreset: { id: `${mode}-preset` },
          mode,
        },
      })
    }
  })

  it('prefers a module provider snapshot over the selected auxiliary provider', async () => {
    const input = recipe('plugin') as any
    input.auxProviders = {
      memory: { backend: 'plugin', modelPreset: { id: 'memory-preset' } },
    }
    input.moduleProviders = {
      'module-1': { backend: 'plugin', modelPreset: { id: 'module-preset' } },
    }
    const waiting = await executeRevenantLua({
      code: `
                onOutput = async(function(id)
                    axLLM(id, {{ role = 'user', content = 'judge' }}, false, { mode = 'memory' })
                end)
            `,
      mode: 'output',
      data: '',
      recipe: input,
      chat: input.chat,
      moduleId: 'module-1',
    })
    expect(waiting.action).toMatchObject({
      kind: 'provider.axllm',
      payload: {
        mode: 'memory',
        backend: 'plugin',
        modelPreset: { id: 'module-preset' },
      },
    })
  })

  it.each([
    ['', { prompt: 'prompt', negativePrompt: 'negative' }],
    [", { orientation = 'portrait' }", { prompt: 'prompt', negativePrompt: 'negative', orientation: 'portrait' }],
    [
      ", { orientation = 'landscape', name = 'Scene sketch' }",
      {
        prompt: 'prompt',
        negativePrompt: 'negative',
        orientation: 'landscape',
        name: 'Scene sketch',
      },
    ],
    [', { characters = {} }', { prompt: 'prompt', negativePrompt: 'negative', characters: [] }],
    [
      ", { characters = {{prompt = 'red hair', negative = 'hat', x = 0.25, y = 1}}, use_coords = false }",
      {
        prompt: 'prompt',
        negativePrompt: 'negative',
        use_coords: false,
        characters: [{ prompt: 'red hair', negative: 'hat', x: 0.25, y: 0.9 }],
      },
    ],
  ])('forwards generateImage options %j', async (options, payload) => {
    const waiting = await executeRevenantLua({
      code: `onOutput = async(function(id) generateImage(id, 'prompt', 'negative'${options}):await() end)`,
      mode: 'output',
      data: '',
      recipe: recipe(),
      chat: recipe().chat,
    })
    expect(waiting.action).toMatchObject({ kind: 'image.generate', payload })
  })

  it('preserves a replayable client action when Lua pcall catches its suspension', async () => {
    const input = recipe('plugin') as any
    input.auxProviders = {
      otherAx: { backend: 'plugin', modelPreset: { id: 'ax-preset' } },
    }
    const code = `
            onOutput = async(function(id)
                local result
                local ok, err = pcall(function()
                    result = axLLM(id, {{ role = 'user', content = 'status' }})
                end)
                if ok then
                    setChatVar(id, 'result', result.result)
                else
                    log('caught: ' .. tostring(err))
                end
            end)
        `
    const waiting = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: input,
      chat: input.chat,
    })
    expect(waiting).toMatchObject({
      status: 'waiting_client',
      action: {
        actionId: 'lua.provider.axllm:0',
        kind: 'provider.axllm',
      },
    })
    const completed = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: input,
      chat: input.chat,
      responses: {
        'lua.provider.axllm:0': { success: true, result: 'generated status' },
      },
    })
    expect(completed.status).toBe('completed')
    expect(completed.chat.scriptstate).toEqual({ $result: 'generated status' })
  })

  it('distinguishes indexed greetings from the selected chat greeting', async () => {
    const input = recipe('http')
    Object.assign(input.character, { firstMessage: 'default', alternateGreetings: ['one', 'two'] })
    const result = await executeRevenantLua({
      code: `
        function onOutput(id)
          setChatVar(id, 'base', getCharacterFirstMessage(id, -1))
          setChatVar(id, 'alt', getCharacterFirstMessage(id, 0))
          setChatVar(id, 'missing', getCharacterFirstMessage(id, 2))
          setChatVar(id, 'last', getCharacterLastMessage(id))
        end
      `,
      mode: 'output',
      data: '',
      recipe: input,
      chat: { ...input.chat, message: [], fmIndex: 1 },
    })
    expect(result.chat.scriptstate).toMatchObject({ $base: 'default', $alt: 'one', $missing: '', $last: 'two' })
  })

  it('supports canonical character, chat, and local lorebook APIs', async () => {
    const input = recipe('http') as any
    input.character.firstMessage = 'first'
    input.character.backgroundHTML = 'old background'
    input.chat.note = 'author note'
    input.chat.localLore = []
    const result = await executeRevenantLua({
      code: `
                function onOutput(id)
                    setChatVar(id, 'first-before', getCharacterFirstMessage(id))
                    setChatVar(id, 'last-char', getCharacterLastMessage(id))
                    setChatVar(id, 'author-note', getAuthorsNote(id))
                    setCharacterFirstMessage(id, 'new first')
                    setBackgroundEmbedding(id, 'new background')
                    upsertLocalLoreBook(id, 'entry', 'content', {
                        alwaysActive = true, key = 'key', insertOrder = 12
                    })
                    setChatVar(id, 'lore', getLoreBooks(id, 'entry')[1].content)
                end
            `,
      mode: 'output',
      data: '',
      recipe: input,
      chat: input.chat,
    })
    expect(result.chat.scriptstate).toMatchObject({
      '$first-before': 'first',
      '$last-char': 'old',
      '$author-note': 'author note',
      $lore: 'content',
    })
    expect(result.chat.localLore).toEqual([
      expect.objectContaining({
        comment: 'entry',
        content: 'content',
        alwaysActive: true,
        key: 'key',
        insertorder: 12,
      }),
    ])
    expect(result.mutations).toEqual({
      character: {
        firstMessage: 'new first',
        backgroundHTML: 'new background',
      },
    })
  })

  it('suspends tokenization through a replayable utility action', async () => {
    const input = recipe('http')
    const code = `
            onOutput = async(function(id)
                local count = getTokens(id, 'hello world'):await()
                setChatVar(id, 'tokens', count)
            end)
        `
    const waiting = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: input,
      chat: input.chat,
    })
    expect(waiting.action).toMatchObject({
      actionId: 'lua.utility.tokenize:0',
      kind: 'utility.tokenize',
      payload: { text: 'hello world' },
    })
    const completed = await executeRevenantLua({
      code,
      mode: 'output',
      data: '',
      recipe: input,
      chat: input.chat,
      responses: { 'lua.utility.tokenize:0': 2 },
    })
    expect(completed.chat.scriptstate).toEqual({ $tokens: '2' })
  })
})
