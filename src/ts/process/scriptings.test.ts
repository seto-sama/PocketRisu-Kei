import type { OpenAIChat } from './index.svelte'
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../parser/cbsParser', () => ({ risuChatParser: (text: string) => text }))
const state = vi.hoisted(() => ({
    db: {} as any,
    selection: { selId: 0 },
    alertInput: vi.fn(),
    request: vi.fn(async (_options?: any, _mode?: string) => ({ type: 'success', result: 'client result' })),
    image: vi.fn(async () => '{{inlayed::image}}'),
    moduleLorebooks: [] as any[],
    jobs: [] as any[],
    save: vi.fn(async () => {}),
    consume: vi.fn(async (_id: string) => {}),
}))
vi.mock('../storage/database.svelte', () => ({
    getDatabase: () => state.db,
    getCurrentChat: () => state.db.characters[0].chats[0],
    normalizeChat: (chat: unknown) => chat,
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
vi.mock('../util', () => ({
    parseKeyValue: (text = '') =>
        text
            .split('\n')
            .filter(Boolean)
            .map(line => line.split('=')),
}))
vi.mock('../globalApi.svelte', () => ({ requestImmediateSave: state.save }))
vi.mock('../tokenizer', () => ({}))
vi.mock('./modules', () => ({ getModuleTriggers: () => [], getModuleLorebooks: () => state.moduleLorebooks }))
vi.mock('./files/inlays', () => ({}))
vi.mock('./lorebook.svelte', () => ({}))
vi.mock('./command', () => ({ processMultiCommand: vi.fn() }))
vi.mock('./revenant', async () => import('./revenant/types'))
vi.mock('./revenant/auxiliary', () => ({
    findRecoverableAuxiliaryGeneration: async (predicate: (job: any) => boolean) => state.jobs.find(predicate),
    listRecoverableAuxiliaryGenerations: async () => state.jobs,
    resolveRecoverableAuxiliaryGenerations: async (options: any) =>
        state.jobs.filter(
            job => options.isContext(job.operationContext) && options.matchesContext(job.operationContext),
        ),
    consumeRecoverableAuxiliaryGeneration: state.consume,
}))
vi.mock('./revenant/workflow/imageWorkflow', () => ({ generateImageThroughWorkflow: state.image }))
vi.mock('./revenant/postprocess', async () => import('./revenant/postprocess/luaWrapper'))
vi.mock('./memory/hypamemory', () => ({
    HypaProcesser: class {
        async addText() {}
        async similaritySearch() {
            return [
                ['second', 0.9],
                ['first', 0.4],
            ]
        }
    },
}))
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

it('preserves Lua values and numeric keys through the browser variable adapter', async () => {
    const { runScripted } = await import('./scriptings')
    const chat = { message: [], scriptstate: { $__empty: '', $__list: '[1,null,3]', $__large: '1e20' } }
    const result = await runScripted(
        `
        function onStart(id)
            assert(getState(id, 'missing') == nil)
            assert(getState(id, 'empty') == nil)
            assert(select('#', getState(id, 'missing')) == 1)
            assert(getChat(id, 5) == nil and select('#', getChat(id, 5)) == 1)
            assert(getState(id, 'list')[2] == nil and math.type(getState(id, 'large')) == 'float')
            setState(id, 1.0, 'one')
            assert(getState(id, 1.0) == 'one')
            return 'completed'
        end
    `,
        {
            char: { type: 'character', defaultVariables: '' } as never,
            chat: chat as never,
            mode: 'start',
        },
    )

    expect(result.res).toBe('completed')
    expect(chat.scriptstate).not.toHaveProperty('$__missing')
})

it('returns plain Lua tables from client APIs without exposing JS constructors', async () => {
    const { runScripted } = await import('./scriptings')
    const result = await runScripted(
        `
        onStart = async(function(id)
            local response = simpleLLM(id, 'prompt'):await()
            assert(type(response) == 'table')
            assert(response.constructor == nil)
            assert(response.success == true)
            local scores = similarity(id, 'query', {'first', 'second'}):await()
            assert(type(scores) == 'table' and scores.constructor == nil)
            local names = {}
            for _, score in ipairs(scores) do
                assert(type(score) == 'table' and score.constructor == nil)
                table.insert(names, score[1])
            end
            return response.result .. ':' .. table.concat(names, ',')
        end)
    `,
        {
            char: { type: 'character' } as never,
            chat: { message: [] } as never,
            setVar: () => {},
            getVar: () => 'null',
            lowLevelAccess: true,
            mode: 'start',
        },
    )

    expect(result.res).toBe('client result:second,first')
    expect(result.stopSending).toBe(false)
})

it('passes Lua alertInput default values through the browser adapter', async () => {
    const { runScripted } = await import('./scriptings')
    state.alertInput.mockResolvedValueOnce('typed')
    const result = await runScripted(
        `
        onStart = async(function(id)
            return alertInput(id, 'Preset name', 'Existing name'):await()
        end)
    `,
        {
            char: { type: 'character' } as never,
            chat: { message: [] } as never,
            mode: 'start',
        },
    )

    expect(result.res).toBe('typed')
    expect(state.alertInput).toHaveBeenCalledExactlyOnceWith('Preset name', undefined, 'Existing name')
})

it.each(['button', 'manual'])(
    'keeps %s Lua variables, lore and character mutations on the starting chat',
    async mode => {
        const { runLuaInteractionTrigger } = await import('./scriptings')
        const origin = { id: 'origin', message: [], localLore: [], scriptstate: { $value: 'origin' } }
        const other = { id: 'other', message: [], localLore: [], scriptstate: { $value: 'other' } }
        const callback = mode === 'button' ? 'onButtonClick' : 'run'
        const code = `${callback} = async(function(id)
        alertInput(id, 'wait'):await()
        setChatVar(id, 'value', getChatVar(id, 'value') .. '-changed')
        upsertLocalLoreBook(id, 'local', 'content', {})
        setName(id, 'Updated')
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
        state.selection.selId = 0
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
        expect(other.scriptstate.$value).toBe('other')
        expect(other.localLore).toEqual([])
        expect(character.name).toBe('Updated')
        expect(another.name).toBe('Another')
    },
)

it('uses the selected auxiliary mode with the originating chat and module', async () => {
    state.request.mockImplementation(async (_options, mode) => ({ type: 'success', result: mode! }))
    const { runScripted } = await import('./scriptings')
    const chat = { id: 'origin', message: [] }
    const result = await runScripted(
        `
        onStart = async(function(id)
            for _, mode in ipairs({'memory', 'otherAx', 'submodel', 'translate'}) do
                local response = axLLM(id, {{role = 'user', content = 'prompt'}}, false, {mode = mode})
                assert(response.success and response.result == mode)
            end
            local retired = axLLM(id, {{role = 'user', content = 'retired'}}, false, {mode = 'emotion'})
            assert(retired.success and retired.result == 'otherAx')
            local response = axLLM(id, {{role = 'user', content = 'default'}})
            local invalid = axLLM(id, {{role = 'user', content = 'invalid'}}, false, {mode = 'model'})
            assert(not invalid.success and invalid.result == 'Error: Invalid axLLM mode: model')
            return response.result
        end)
    `,
        {
            char: { type: 'character' } as never,
            chat: chat as never,
            mode: 'start',
            moduleId: 'module',
            lowLevelAccess: true,
        },
    )

    expect(result.res).toBe('otherAx')
    for (const [options] of state.request.mock.calls) {
        expect(options).toMatchObject({ currentChat: chat, moduleId: 'module' })
    }
})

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

it('forwards image options and rejects invalid values before generation', async () => {
    const { runScripted } = await import('./scriptings')
    const result = await runScripted(
        `
        onStart = async(function(id)
            local reference = generateImage(id, 'portrait', 'blur', {
                orientation = 'landscape', name = 'Scene sketch',
                characters = {{prompt = 'red hair', x = 0.25}}, use_coords = false
            }):await()
            assert(generateImage(id, 'invalid', '', {orientation = 'square'}):await() == 'Error: Image orientation must be landscape or portrait, received square')
            assert(generateImage(id, 'invalid', '', {characters = {[2] = {prompt = 'gap'}}}):await() == 'Error: Image characters must be a list with no gaps or named keys')
            assert(string.find(generateImage(id, 'invalid', '', {characters = {{prompt = 1}}}):await(), 'Error:') == 1)
            return reference
        end)
    `,
        {
            char: { type: 'character', chaId: 'character' } as never,
            chat: { id: 'origin', message: [] } as never,
            lowLevelAccess: true,
            mode: 'start',
        },
    )
    expect(result.res).toBe('{{inlayed::image}}')
    expect(state.image).toHaveBeenCalledExactlyOnceWith({
        characterId: 'character',
        roomId: 'origin',
        prompt: 'portrait',
        negativePrompt: 'blur',
        orientation: 'landscape',
        name: 'Scene sketch',
        characters: [{ prompt: 'red hair', x: 0.25, y: 0 }],
        use_coords: false,
    })
})

it('keeps form submissions separate and recovers their original input and model result', async () => {
    const { runLuaInteractionTrigger, recoverRevenantLuaJobsForChat } = await import('./scriptings')
    const chat = { id: 'recover-origin', message: [{ role: 'user', data: 'form', chatId: 'anchor' }] }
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
    state.request.mockImplementationOnce(async (...args: any[]) => {
        const context = args[0].revenantOperationContext
        state.jobs.push({
            jobId: 'finished-model',
            status: 'generated',
            operationContext: context,
            projection: { content: 'saved answer' },
        })
        throw new Error('page disconnected')
    })
    try {
        await runLuaInteractionTrigger('form', character as never, 'settings', chat as never, {
            data: { value: 'first' },
        })
        expect(state.jobs).toHaveLength(1)
        state.request.mockClear()
        state.request.mockImplementationOnce(async options => {
            const context = options.revenantOperationContext
            state.jobs.push({ jobId: 'second-model', status: 'generated', operationContext: context })
            return { type: 'success', result: 'second answer' }
        })
        await runLuaInteractionTrigger('form', character as never, 'settings', chat as never, {
            data: { value: 'second' },
        })
        expect(state.request).toHaveBeenCalledTimes(1)
        expect((character.chats[0] as any).scriptstate.$submitted).toBe('settings:second:second answer')

        state.request.mockClear()
        state.save.mockClear()
        state.consume.mockClear()
        state.save.mockImplementationOnce(async () => {
            expect(state.consume).not.toHaveBeenCalled()
        })
        ;(character.chats[0] as any).scriptstate.$reverseFields = 'yes'
        const local = state.jobs[0]
        expect(local.operationContext.sessionId).toBeTruthy()
        state.jobs.unshift({
            ...local,
            jobId: 'remote',
            projection: { content: 'remote answer' },
            operationContext: { ...local.operationContext, sessionId: 'another-tab' },
        })
        await expect(recoverRevenantLuaJobsForChat(character as never, character.chats[0] as never)).resolves.toBe(1)
        expect(state.request).not.toHaveBeenCalled()
        expect((character.chats[0] as any).scriptstate.$submitted).toBe('settings:first:saved answer')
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
    const request = (prompt: unknown[]) => runLuaEditTrigger(char as never, 'editRequest', prompt as OpenAIChat[])
    return { chats, edit, render, request }
}

it('passes request prompts to Lua as tables and keeps empty arrays on the way back', async () => {
    const code = `
        listenEdit('editRequest', function(id, prompt, meta)
            assert(type(meta) == 'table' and prompt[1].name == nil)
            table.remove(prompt[2].multimodals, 1)
            prompt[1].content = prompt[1].content .. '-edited'
            table.insert(prompt, { role = 'system', content = getChat(id, 0).data })
            return prompt
        end)
    `
    const { chats, request } = await editFixture(code)
    chats[0].message.push({ role: 'user', data: '첫 메시지' })
    const images = [{ type: 'image', base64: 'a' }]
    const prompt = [
        { role: 'user', content: '안녕', name: null, multimodals: images },
        { role: 'user', content: '', multimodals: images },
    ]
    await expect(request(prompt)).resolves.toEqual([
        { role: 'user', content: '안녕-edited', multimodals: images },
        { role: 'user', content: '', multimodals: [] },
        { role: 'system', content: '첫 메시지' },
    ])
})

it.each([
    ['a non-list result', `return 'not a prompt'`],
    ['a sparse list field', `prompt[1].multimodals[1] = nil return prompt`],
    ['a function', `prompt[1].content = getChat return prompt`],
])('keeps the request prompt when a listener returns %s', async (_name, body) => {
    const code = `listenEdit('editRequest', function(id, prompt) ${body} end)`
    const { request } = await editFixture(code)
    const images = [
        { type: 'image', base64: 'a' },
        { type: 'image', base64: 'b' },
    ]
    const prompt = [{ role: 'user', content: 'kept', multimodals: images }]
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
        await expect(request(prompt)).resolves.toEqual(prompt)
    } finally {
        errors.mockRestore()
    }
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

it('keeps earlier listeners warm when the chain exceeds the cache', async () => {
    const code = `
        local calls = 0
        listenEdit('editDisplay', function(id, value)
            calls = calls + 1
            return value .. calls
        end)
    `
    const { render } = await editFixture(...Array(20).fill(code))
    expect(await render()).toBe('1'.repeat(20))
    expect(await render()).toMatch(/^2+1+$/)
})

it('skips queued display writes after switching rooms', async () => {
    const { chats, render } = await editFixture(`
        listenEdit('editDisplay', function(id, value)
            setChatVar(id, 'seen', value)
            return value
        end)
    `)
    const pending = render('old')
    chats[0] = { ...chats[0], id: 'after', scriptstate: {} }
    await pending
    expect(chats[0].scriptstate).toEqual({})
    await render('new')
    expect(chats[0].scriptstate).toEqual({ $seen: 'new' })
})

it('discards Lua state after a display listener fails', async () => {
    const { render } = await editFixture(`
        local previous = 'fresh'
        listenEdit('editDisplay', function(id, value)
            local result = previous
            previous = value
            assert(value ~= 'fail')
            return result
        end)
    `)
    await expect(render('first')).resolves.toBe('fresh')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
        await expect(render('fail')).resolves.toBe('fail')
    } finally {
        errors.mockRestore()
    }
    await expect(render('retry')).resolves.toBe('fresh')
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
