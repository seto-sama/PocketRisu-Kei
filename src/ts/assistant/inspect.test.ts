import { expect, it, onTestFinished, vi } from 'vitest'
import type { BookmarkCatalogEntry } from '../bookmarks/bookmarkTypes'
import { resolveChatVar } from '../parser/chatVarCore'
import { emptyModelBinding } from '../preset/types'
import { MaskSession } from './structureMask'
import { locateProposals, reviveProposal } from './changes'
import { assetPath } from './fields'
import { createInspector } from './inspect'
import { findLines } from './lineMatches'
import type { RegexRequest } from './regexWorker'
import { ToolError } from './toolError'
import type { Context, MessageTranslations, Proposal, SettingField, ToolArgs } from './types'
import type { character, Chat, Database } from '../storage/database.svelte'

type SyncTool = (name: string, args: ToolArgs) => string
const allow = { cbsNames: new Set(['getvar']) }

function setup(session: MaskSession | null = null, history = false, question = '') {
  const card = {
    desc: 'hidden prose {{getvar::hiddenKey}}',
    customscript: [{ type: 'editinput', out: '{{getvar::hiddenKey}}' }],
    globalLore: [{ content: 'hidden lore', alwaysActive: true }],
    additionalAssets: [['hiddenKey', 'assets/sample.png', 'png']],
    modules: ['active'],
    alternateGreetings: [],
  } as character
  const chat = {
    localLore: [{ content: 'hidden local' }],
    bindedBotPreset: 'bound',
    message: [{ chatId: 'first', role: 'char', data: 'hidden history' }],
  } as Chat
  const db = {
    requestRetrys: 1,
    useStreaming: true,
    voyageApiKey: 'excluded',
    modules: [
      {
        id: 'active',
        trigger: [{ type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local hiddenKey = 2' }] }],
      },
      { id: 'inactive', trigger: [{ effect: [{ type: 'triggerlua', code: 'return 99' }] }] },
    ],
    botPresets: [
      {
        id: 'bound',
        promptTemplate: [
          { type: 'chat', rangeStart: 2, rangeEnd: 'end' },
          { type: 'plain', text: 'hidden preset' },
        ],
      },
    ],
  } as unknown as Database
  const bookmarks: BookmarkCatalogEntry[] = []
  const proposals: Proposal[] = []
  const edit = vi.fn()
  const remove = vi.fn()
  const translations = {
    load: vi.fn<MessageTranslations['load']>(),
    get: vi.fn<MessageTranslations['get']>(),
    set: vi.fn<MessageTranslations['set']>(async () => true),
    link: vi.fn<MessageTranslations['link']>(async () => undefined),
    unlink: vi.fn<MessageTranslations['unlink']>(),
  }
  const dirty = vi.fn()
  // Stands in for a settings row; the real rows come from the settings screens.
  const retries = { id: 'retries' }
  const settings = (): SettingField[] => [
    {
      id: retries.id,
      info: { label: 'Retries' },
      owner: retries,
      value: db.requestRetrys,
      range: [0, 20],
      set: value => (db.requestRetrys = value as number),
    },
  ]
  const context = (): Context => ({
    db,
    card,
    chat,
    bookmarks,
    activatePrompt: id => (db.activePromptPresetId = id),
    toggleTemplate: () => card.customModuleToggle,
    history: history ? { edit, remove, translations } : undefined,
    settings,
    assetExists: name => name === 'present',
  })
  // Only a regex search and a room import answer later.
  const tool = createInspector(session, context, vi.fn(), proposals, dirty, question) as SyncTool
  const read = (section: string, offset = 0) => JSON.parse(tool('list', { section, offset }))
  const search = (query: string): string[] => JSON.parse(tool('search', { query })).matches.map(hit => hit.key)
  const change = (target: string, value: string) => tool('propose_edit', { target, value })
  const save = (changes = proposals) =>
    JSON.stringify(changes.map(({ data, ...proposal }) => ({ ...proposal, change: data() })))
  function load(saved: string) {
    const loaded: Proposal[] = JSON.parse(saved)
    for (const proposal of loaded) reviveProposal({ context, dirty }, proposal)
    locateProposals(loaded)
    return loaded
  }
  return {
    card,
    chat,
    db,
    bookmarks,
    proposals,
    edit,
    remove,
    translations,
    dirty,
    tool,
    read,
    change,
    search,
    save,
    load,
  }
}

it('only exposes masked fields and preserves cross-section references in Codex', () => {
  const session = new MaskSession(allow)
  const { read, change, proposals, card, tool } = setup(session, true)
  const profile = read('profile').values['profile.desc']
  const key = session.value('hiddenKey')
  expect(profile).toContain(`{{getvar::${key}}}`)
  expect(read('cbs').values['cbs.card.0.out']).toContain(key)
  expect(Object.values(read('lua').values)).toEqual([`local ${key} = 2`])
  expect(read('lorebook').values).toHaveProperty(['lorebook.local.0.content'])
  expect(read('prompt').info[0].range).toEqual([2, 'end'])
  for (const section of ['profile', 'cbs', 'lua', 'lorebook', 'prompt']) {
    expect(JSON.stringify(read(section))).not.toContain('hidden')
  }
  const opened = tool('read', { keys: ['lorebook.local.0', 'profile.desc', 'history.0'], offset: 0 })
  expect(JSON.parse(opened)).toMatchObject({ values: { 'profile.desc': profile }, missing: ['history.0'] })
  expect(opened).not.toContain('hidden')
  expect(() => read('history')).toThrow()
  const matches = JSON.parse(tool('search', { query: '⟦' })).matches
  expect(matches.some(hit => hit.key.startsWith('history.'))).toBe(false)
  expect(() => change('history.0.data', 'new')).toThrow()
  expect(() => tool('propose_remove', { target: 'history.0' })).toThrow()
  expect(() => change('profile.desc', '⟦V999⟧')).toThrow()
  change('profile.desc', profile + '!')
  expect(proposals[0].after).toBe(card.desc + '!')
})

it('masks individual lore keys while preserving field positions and whitespace on edits', async () => {
  const session = new MaskSession()
  const { card, read, change, proposals } = setup(session)
  const entry = card.globalLore[0]
  Object.assign(entry, {
    comment: '123',
    key: 'leaf, , 73',
    secondkey: 'shade, leaf',
    alwaysActive: false,
    selective: true,
  })
  const { values } = read('lorebook')
  const prefix = 'lorebook.card.0.'
  expect(values[prefix + 'comment']).toBe(session.name('123'))
  expect(values[prefix + 'key']).toBe(session.name('leaf') + ', , ' + session.name('73'))
  expect(values[prefix + 'secondkey']).toBe(session.name('shade') + ', ' + session.name('leaf'))
  change(prefix + 'key', values[prefix + 'key'].replace(session.name('73'), 'branch'))
  await proposals[0].apply()
  expect(entry.key).toBe('leaf, , branch')
})

it('shows names in their own fields without revealing the same words in masked content', () => {
  const { read, db, chat, card, change, search } = setup(new MaskSession())
  card.name = 'Orchid'
  card.nickname = 'Iris'
  card.desc = chat.name = 'Orchid'
  card.chats = [chat]
  Object.assign(db, {
    selectedPersona: 0,
    username: 'Juniper',
    personaPrompt: 'Orchid',
    personas: [{ name: 'old' }, { name: 'Cedar', personaPrompt: 'Orchid' }],
    translatorPresets: [{ name: 'Bilingual', prompt: 'private' }],
    togglePresets: [{ name: 'Dusk', values: { toggle_light: 'private' } }],
    ttsPresets: [{ name: 'Narrator', settings: { elevenLabsKey: 'private' } }],
  })
  db.botPresets[0].name = 'Dialogue'
  db.botPresets[0].promptTemplate[1].name = 'Opening'
  expect(read('profile').values).toMatchObject({ 'profile.name': 'Orchid', 'profile.nickname': 'Iris' })
  expect(read('persona').values).toMatchObject({ 'persona.0.name': 'Juniper', 'persona.1.name': 'Cedar' })
  const prompt = read('prompt')
  expect(prompt.values['prompt.name']).toBe('Dialogue')
  expect(JSON.stringify(prompt)).not.toMatch(/Opening|hidden/)
  expect(read('presets').values).toEqual({
    'presets.toggle.0.name': 'Dusk',
    'presets.prompt.0.name': 'Dialogue',
    'presets.translation.0.name': 'Bilingual',
    'presets.tts.0.name': 'Narrator',
  })
  expect(() => change('presets.tts.0.name', 'Edited')).toThrow(/read-only/)
  expect(JSON.stringify(read('rooms'))).not.toContain('Orchid')
  expect(search('Orchid')).toEqual(['profile.name'])
  expect(search('Bilingual')).toEqual(['presets.translation.0.name'])
  expect(search('Dusk')).toEqual(['presets.toggle.0.name'])
  expect(search('private')).toEqual([])
  expect(search('Opening')).toEqual([])
  db.activePromptPresetId = 'bound'
  db.promptTemplate = [{ type: 'chatML', name: 'Live block', text: 'private' }]
  chat.bindedBotPreset = ''
  const active = read('prompt')
  expect(active.values['prompt.name']).toBe('Dialogue')
  expect(JSON.stringify(active)).not.toMatch(/Live block|private/)
})

it('masks the names in the list of cards, marking one the question names', () => {
  const [card, other] = ['Orchid', 'Iris'].map(name => ({ name }) as character)
  const db = { characters: [card, other] } as Database
  const context = () => ({ db, card })
  const tool = createInspector(new MaskSession(), context, vi.fn(), [], vi.fn(), 'fix iris too') as SyncTool
  const list = tool('list', { section: 'characters' })
  expect(list).not.toMatch(/Orchid|Iris/)
  expect(JSON.parse(list).info).toMatchObject([
    { prefix: 'characters.0', current: true },
    { prefix: 'characters.1', mentionedAt: 4 },
  ])
})

it('keeps message numbers and bookmark positions available without granting access to chat text', () => {
  for (const session of [null, new MaskSession()]) {
    const { read, change, db, card, chat, tool, bookmarks } = setup(session, !session, 'find hidden title')
    chat.id = 'room'
    card.chaId = 'card'
    card.chats = [chat]
    chat.message.push({ role: 'user', data: 'hidden words' })
    db.bookmarkTags = [{ id: 't', name: 'hidden tag' }]
    const mark = {
      characterId: 'card',
      chatId: 'room',
      messageId: 'first',
      tagIds: ['t'],
      name: 'hidden title',
      customName: 'hidden title',
      preview: 'hidden preview',
      messageIndex: 0,
      sortOrder: 0,
    }
    bookmarks.push(
      mark,
      { ...mark, characterId: 'other', name: 'outside' },
      { ...mark, chatId: 'other', name: 'outside' },
    )
    expect(read('rooms').info[0]).toMatchObject({ current: true, messages: 2 })
    expect(read('message_index')).toMatchObject({
      info: [
        { prefix: 'history.1', index: 1, role: 'user' },
        { prefix: 'history.0', index: 0, role: 'char' },
      ],
      values: {},
    })
    const result = read('bookmarks')
    expect(result.info).toMatchObject([{ prefix: 'bookmarks.0', index: 0, historyOffset: 1 }])
    expect(result.values['bookmarks.0.name']).toBe(session ? session.value(mark.name) : mark.name)
    expect(() => change('bookmarks.0.tags', 'x')).toThrow(/read-only/)
    expect(() => tool('propose_remove', { target: 'history.0' })).toThrow()
    const matches = JSON.parse(tool('search', { query: 'hidden tag' })).matches
    if (session) {
      expect(JSON.stringify(result)).not.toContain('hidden')
      expect(result.info[0].mentionedAt).toBe(5)
      expect(matches).toEqual([])
      bookmarks[0] = { ...mark, customName: null, name: '2345', preview: '2345' }
      expect(JSON.stringify(read('bookmarks'))).not.toContain('2345')
    } else {
      expect(matches[0].key).toBe('bookmarks.0.tags')
      expect(read('history', result.info[0].historyOffset).values['history.0.data']).toBe('hidden history')
    }
  }
})

it.each<[string, (tools: ReturnType<typeof setup>) => unknown]>([
  ['message_index', ({ read }) => read('message_index')],
  ['a key', ({ tool }) => tool('read', { keys: ['history.1.data'], offset: 0 })],
  ['a search', ({ search }) => search('text')],
])('bookmarks by a number seen in %s only while it points to the same message', (_, look) => {
  const tools = setup(null, true)
  const { tool, chat, proposals } = tools
  chat.message = ['a', 'b', 'c'].map(chatId => ({ chatId, role: 'char', data: 'text' }))
  const add = () => tool('propose_add', { kind: 'bookmark', value: JSON.stringify({ index: 1, name: 'mark' }) })
  expect(add).toThrow(/message_index/)
  look(tools)
  chat.message.shift()
  expect(add).toThrow(/message_index/)
  look(tools)
  add()
  expect(proposals[0].data()).toMatchObject({ messageId: 'c' })
})

it('reviews room and global bindings by name, validates choices by id and keeps auxiliary slots independent', async () => {
  const { read, change, chat, db, proposals, dirty } = setup(new MaskSession())
  Object.assign(db, {
    modelPresets: [
      { id: 'one', name: 'Alpha' },
      { id: 'two', name: 'Beta', userValues: { key: 'secret' } },
    ],
    personas: [{ id: 'p', name: 'Gamma' }],
    defaultModelBinding: { ...emptyModelBinding(), main: 'one' },
  })
  db.botPresets[0].name = 'Original'
  db.modules[0].name = 'private module'
  const view = read('bindings')
  expect(Object.fromEntries(view.info.map(item => [item.prefix, item.name]))).toMatchObject({
    'model.0': 'Alpha',
    'model.1': 'Beta',
    'persona.0': 'Gamma',
    'prompt.0': 'Original',
  })
  expect(JSON.stringify(view)).not.toMatch(/private module|secret|"one"|"two"/)
  expect(view.values).toMatchObject({ 'bindings.chat.main': 'model.0', 'bindings.chat.prompt': 'prompt.0' })
  expect(() => change('bindings.chat.main', 'two')).toThrow()
  expect(() => change('bindings.chat.main', 'persona.0')).toThrow()
  change('bindings.chat.main', 'model.1')
  change('bindings.chat.translate', 'model.0')
  change('bindings.chat.persona', 'persona.0')
  change('bindings.chat.prompt', '')
  change('bindings.default.sub', 'model.1')
  expect(chat.modelBinding).toBeUndefined()
  expect(proposals[0].after).toContain('Beta')
  db.modelPresets.reverse()
  chat.isStreaming = true
  expect(await proposals[0].apply()).toBeNull()
  chat.isStreaming = false
  const undo = await Promise.all(proposals.map(p => p.apply()))
  expect(chat).toMatchObject({
    bindedPersona: 'p',
    bindedBotPreset: '',
    modelBinding: { main: 'two', aux: { translate: 'one' } },
  })
  expect(db.defaultModelBinding).toEqual({ ...emptyModelBinding(), main: 'one', sub: 'two' })
  expect(dirty).toHaveBeenCalledTimes(4)
  for (const revert of undo.reverse()) expect(await revert()).toBe(true)
  expect(chat.bindedBotPreset).toBe('bound')
  expect(chat.modelBinding).toBeUndefined()
  db.modelPresets.shift()
  expect(await proposals[0].apply()).toBeNull()
  db.showModelInSidebar = false
  db.showPersonaInSidebar = false
  expect(read('bindings').values).not.toHaveProperty(['bindings.chat.main'])
  expect(await proposals[2].apply()).toBeNull()
})

it('keeps prompt activation, module scope and live and pinned toggles reversible', async () => {
  const { db, chat, card, read, change, proposals } = setup(new MaskSession())
  Object.assign(db, { modelPresets: [], personas: [], globalChatVariables: { toggle_speed: '0' } })
  chat.bindedBotPreset = ''
  db.activePromptPresetId = 'other'
  card.customModuleToggle = 'speed=hidden label=select=slow,fast'
  chat.savedToggleValues = { toggle_speed: '1' }
  read('bindings')
  change('bindings.chat.prompt', 'prompt.0')
  change('bindings.module.0.scope', 'chat')
  const toggles = read('toggles')
  expect(JSON.stringify(toggles)).not.toMatch(/hidden|slow|fast|speed/)
  card.desc = '{{#when::toggle::speed}}{{getglobalvar::toggle_speed}}{{/when}}'
  const key = toggles.info[0].toggleKey
  const desc = read('profile').values['profile.desc']
  expect(desc).toContain('::toggle::' + key + '}}')
  expect(desc).toContain('::toggle_' + key + '}}')
  expect(toggles.values).toEqual({ 'toggles.0.live': '0', 'toggles.0.saved': '1' })
  expect(() => change('toggles.0.saved', '2')).toThrow()
  change('toggles.0.live', '1')
  const undo = await Promise.all(proposals.map(p => p.apply()))
  expect(db.activePromptPresetId).toBe('bound')
  expect(card.modules).toEqual([])
  expect(chat.modules).toEqual(['active'])
  expect(db.globalChatVariables.toggle_speed).toBe('1')
  for (const revert of undo.reverse()) expect(await revert()).toBe(true)
  expect(db.activePromptPresetId).toBe('other')
  expect(card.modules).toEqual(['active'])
  expect(db.globalChatVariables.toggle_speed).toBe('0')
  expect(chat.savedToggleValues.toggle_speed).toBe('1')
})

it('installs a reviewed module without accepting privileges or external endpoints', async () => {
  const { db, chat, tool, proposals } = setup()
  const add = (regex: object[]) =>
    tool('propose_add', {
      kind: 'module',
      value: JSON.stringify({
        name: 'Demo',
        lua: 'return 1',
        lorebook: [{ content: 'Notes' }],
        regex,
        enableInChat: true,
        lowLevelAccess: true,
        mcp: { url: 'ignored' },
      }),
    })
  expect(() => add([{ type: 'unknown' }])).toThrow()
  add([{ type: 'editdisplay', flag: 'gi' }])
  expect(db.modules).toHaveLength(2)
  expect(chat.modules).toBeUndefined()
  await proposals[0].apply()
  const module = db.modules.at(-1)
  expect(module).toMatchObject({
    name: 'Demo',
    trigger: [{ effect: [{ type: 'triggerlua' }] }],
    regex: [{ ableFlag: true }],
    lorebook: [{ content: 'Notes' }],
  })
  expect(module.lowLevelAccess).toBeFalsy()
  expect(module.mcp).toBeUndefined()
  expect(chat.modules).toEqual([module.id])
})

it('maps summary references to message numbers and keeps summaries out of masked searches', async () => {
  for (const session of [null, new MaskSession()]) {
    const { chat, read, change, tool, proposals } = setup(session, true)
    const summary = { text: 'private recap', chatMemos: ['first'], isImportant: false }
    chat.hypaV3Data = { summaries: [summary] }
    if (session) {
      expect(() => read('memory')).toThrow()
      expect(JSON.parse(tool('search', { query: 'recap' })).matches).toEqual([])
      const transfer = () =>
        tool('propose_add', {
          kind: 'chat',
          value: JSON.stringify({ name: 'Next', copyState: true, summaryIndexes: [0] }),
        })
      expect(transfer).toThrow(/memory_index/)
      expect(read('memory_index')).toMatchObject({ info: [{ prefix: 'memory.0', messages: [0] }], values: {} })
      expect(transfer()).not.toContain('private')
      expect(proposals[0].after).not.toContain('private')
      summary.text = 'updated'
      expect(transfer).toThrow(/memory_index/)
    } else {
      expect(read('memory').info[0].messages).toEqual([0])
      change('memory.0.isImportant', 'true')
      await proposals[0].apply()
      expect(summary.isImportant).toBe(true)
    }
  }
})

it('lists a large section briefly and opens chosen items in full', () => {
  const { read, tool, card, proposals } = setup()
  const content = 'word '.repeat(200)
  card.globalLore = Array.from({ length: 60 }, (_, i) => ({ comment: 'entry ' + i, key: '', content })) as never
  const listed: string[] = []
  let calls = 0
  for (let offset: number | null = 0; offset !== null; calls++) {
    const page = read('lorebook', offset)
    for (const [key, value] of Object.entries(page.values)) {
      if (/card\.\d+\.content$/.test(key)) expect(value).toBe(`…(${content.length})`)
      if (key.endsWith('.content')) listed.push(key)
    }
    offset = page.nextOffset
  }
  expect(calls).toBeLessThan(4)
  expect(listed).toHaveLength(61)
  const open = (keys: string[], offset = 0) => JSON.parse(tool('read', { keys, offset }))
  const items = open(['lorebook.card.7', 'profile.desc', 'lorebook.card.99', 'unknown.0'])
  expect(items.values).toMatchObject({ 'lorebook.card.7.content': content, 'profile.desc': card.desc })
  expect(items.values).not.toHaveProperty(['lorebook.card.8.content'])
  expect(items.missing).toEqual(['lorebook.card.99', 'unknown.0'])
  open(['lorebook.card.8', 'lorebook.card.9'])
  for (const n of [8, 9]) tool('propose_remove', { target: 'lorebook.card.' + n })
  expect(proposals).toHaveLength(2)
  card.desc = 'a'.repeat(30000) + 'end'
  // Repeating the replacement is not enough while its end was never shown.
  for (let i = 0; i < 2; i++) expect(() => tool('propose_edit', { target: 'profile.desc', value: 'x' })).toThrow()
  const first = open(['profile.desc'])
  expect(open(['profile.desc'], first.continueAt['profile.desc']).values['profile.desc']).toBe('end')
})

it('narrows reads and searches with wildcards in keys', () => {
  const { tool, card } = setup()
  card.globalLore = ['Alpha', 'Beta'].map(comment => ({
    comment,
    key: comment + ' key',
    content: 'shared word',
  })) as never
  const { info, values } = JSON.parse(tool('read', { keys: ['lorebook.card.*.key'], offset: 0 }))
  expect(values).toEqual({ 'lorebook.card.0.key': 'Alpha key', 'lorebook.card.1.key': 'Beta key' })
  expect(info.map(row => row.name)).toEqual(['Alpha', 'Beta'])
  const found = (query: string, keys: string[]) =>
    JSON.parse(tool('search', { query, regex: false, keys })).matches.map(hit => hit.key)
  expect(found('beta', ['lorebook.card.1'])).toEqual(['lorebook.card.1.comment', 'lorebook.card.1.key'])
  expect(found('shared', ['*.content'])).toEqual(['lorebook.card.0.content', 'lorebook.card.1.content'])
  expect(found('shared', ['cbs'])).toEqual([])
  expect(() => found('a', ['*a*b*c*'])).toThrow(/three/)
})

it('searches with a regex over masked text and stops one that hangs', async () => {
  let hang = false
  const terminate = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      onmessage: (event: object) => void
      terminate = terminate
      postMessage({ source, lines, limit }: RegexRequest) {
        const pattern = new RegExp(source, 'i')
        if (!hang) this.onmessage({ data: findLines(lines, line => line.search(pattern), limit) })
      }
    },
  )
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  const { tool } = setup(new MaskSession(allow))
  const search = async (query: string) => JSON.parse(await tool('search', { query, regex: true, keys: [] })).matches
  expect((await search('getvar::⟦v\\d+⟧')).map(hit => hit.key)).toContain('profile.desc')
  expect(await search('hidden|prose')).toEqual([])
  await expect(search('(')).rejects.toThrow(ToolError)
  hang = true
  const stuck = expect(search('x')).rejects.toThrow(/too long/)
  await vi.advanceTimersByTimeAsync(3000)
  await stuck
  expect(terminate).toHaveBeenCalledTimes(3)
})

it('shows matches on long lines and names the item they belong to, masked for Codex', () => {
  for (const session of [null, new MaskSession(allow)]) {
    const { tool, card } = setup(session)
    const entry = card.globalLore[0]
    entry.comment = 'Orchid'
    entry.content = 'padding '.repeat(100) + '{{getvar::target}} end'
    const name = session ? session.name('Orchid') : 'Orchid'
    const { matches } = JSON.parse(tool('search', { query: '{{getvar::' }))
    const match = matches.find(hit => hit.key === 'lorebook.card.0.content')
    expect(match).toMatchObject({ name, text: expect.stringContaining('{{getvar::') })
    const opened = JSON.parse(tool('read', { keys: ['lorebook.card.0.content'], offset: 0 }))
    expect(opened.info).toEqual([{ prefix: 'lorebook.card.0', name }])
  }
})

it('patches unread text, and shows what is there before replacing or removing something else', () => {
  const { tool, change, read, card, proposals } = setup()
  tool('propose_patch', { target: 'profile.desc', edits: [{ find: 'prose', replace: 'text' }] })
  expect(proposals).toHaveLength(1)
  expect(() => change('lorebook.card.0.content', 'new')).toThrow(/hidden lore/)
  change('lorebook.card.0.content', 'new')
  read('lorebook')
  // Another entry has taken the position the model read.
  card.globalLore.unshift({ content: 'other lore' } as (typeof card.globalLore)[0])
  expect(() => change('lorebook.card.0.content', 'new')).toThrow(/other lore/)
  tool('propose_remove', { target: 'lorebook.card.0' })
  expect(proposals.map(proposal => proposal.kind)).toEqual(['edit', 'edit', 'remove'])
})

it('only edits reviewed, unchanged fields', async () => {
  const { read, change, db, card, proposals } = setup()
  expect(() => read('history')).toThrow()
  expect(() => change('profile.desc', 'x')).toThrow()
  expect(read('profile').values['profile.desc']).toBe(card.desc)
  expect(read('settings').values).toEqual({ 'settings.retries': 1 })
  expect(() => change('settings.voyageApiKey', 'x')).toThrow()
  expect(() => change('settings.retries', '-2')).toThrow()
  change('settings.retries', '2')
  expect(db.requestRetrys).toBe(1)
  const undo = await proposals[0].apply()
  expect(db.requestRetrys).toBe(2)
  change('profile.desc', 'new')
  card.desc = 'manual'
  expect(await proposals[1].apply()).toBeNull()
  expect(card.desc).toBe('manual')
  // Undo restores only while the value is still the one it set.
  db.requestRetrys = 3
  expect(await undo()).toBe(false)
  db.requestRetrys = 2
  expect(await undo()).toBe(true)
  expect(db.requestRetrys).toBe(1)
})

it('refuses to link a translation after the active swipe changes', async () => {
  const { read, change, chat, translations, proposals } = setup(null, true)
  translations.get.mockReturnValue({ key: 'source', text: 'old translation' })
  expect(read('history').values['history.0.translation']).toBe('old translation')
  change('history.0.data', 'revised')
  change('history.0.translation', 'new translation')
  chat.message[0].swipes = [chat.message[0].data, 'alternate']
  chat.message[0].swipeId = 1
  chat.message[0].data = 'alternate'
  expect(await proposals[0].apply()).toBeNull()
  expect(translations.link).not.toHaveBeenCalled()
})

it('checks the whole message for changes before deleting and follows shifted messages for patches', async () => {
  const { read, tool, proposals, chat, edit, remove, card } = setup(null, true)
  const first = chat.message[0]
  first.swipes = [first.data, 'another']
  first.swipeId = 0
  const second = { chatId: 'second', role: 'user', data: 'later' } as const
  chat.message.push(second)
  expect(() => tool('propose_remove', { target: 'history.0' })).toThrow()
  read('history')
  tool('propose_remove', { target: 'history.0' })
  tool('propose_patch', { target: 'history.1.data', edits: [{ find: 'later', replace: 'updated' }] })
  expect(proposals[0]).toMatchObject({ kind: 'remove', before: first.data, after: '', swipeCount: 2 })
  expect(edit).not.toHaveBeenCalled()
  chat.isStreaming = true
  expect(await proposals[0].apply()).toBeNull()
  expect(await proposals[1].apply()).toBeNull()
  chat.isStreaming = false
  first.swipes[1] = 'manual'
  expect(await proposals[0].apply()).toBeNull()
  expect(remove).not.toHaveBeenCalled()
  first.swipes[1] = 'another'
  first.disabled = true
  expect(await proposals[0].apply()).toBeNull()
  delete first.disabled
  const restore = vi.fn(() => true)
  remove.mockImplementationOnce(() => {
    chat.message.shift()
    return restore
  })
  const undo = await proposals[0].apply()
  expect(remove).toHaveBeenCalledWith(card, chat, 0)
  await proposals[1].apply()
  expect(edit).toHaveBeenCalledWith(card, chat, second, 'updated')
  chat.isStreaming = true
  expect(await undo()).toBe(false)
  expect(restore).not.toHaveBeenCalled()
  chat.isStreaming = false
  expect(await undo()).toBe(true)
})

it('reads and searches generated image references without making them editable', () => {
  const { read, tool, change, chat } = setup(null, true)
  chat.message = [
    {
      role: 'char',
      kind: 'imageGeneration',
      data: '{{inlayed::frame-b}}',
      swipes: ['{{inlayed::frame-a}}', '{{inlayed::frame-b}}'],
      swipeId: 1,
    },
  ]
  const key = 'history.0.inlayIds'
  expect(read('history').values).toEqual({ [key]: 'frame-b\nframe-a' })
  expect(JSON.parse(tool('search', { query: 'frame-a' })).matches).toMatchObject([{ key, text: 'frame-a' }])
  expect(() => change(key, '')).toThrow(/read-only/)
  expect(() => change('history.0.data', '')).toThrow()
})

it('reports partial search results when older messages require paging', () => {
  const { read, tool, chat } = setup(null, true)
  chat.message[0] = { role: 'char', kind: 'imageGeneration', data: '{{inlayed::frame-c}}' }
  for (let n = 0; n < 200; n++) chat.message.push({ role: 'user', data: String(n) })
  expect(JSON.parse(tool('search', { query: 'frame-c' }))).toEqual({ matches: [], complete: false })
  expect(read('history', 200).values['history.0.inlayIds']).toBe('frame-c')
})

it('keeps asset names masked in Codex and allows renaming only card assets', async () => {
  const session = new MaskSession(allow)
  const { read, card, chat, db, proposals, tool, change } = setup(session)
  card.image = 'assets/icon.png'
  db.modules[0].assets = [['shared', 'assets/shared.png', 'png']]
  const assets = read('assets')
  const asset = assets.info[1]
  expect(asset).toEqual({ prefix: 'assets.card.0', name: session.value('hiddenKey'), ext: 'png' })
  expect(assets.values).toEqual({ 'assets.card.0.name': asset.name })
  expect(JSON.stringify(assets)).not.toMatch(/assets\/|hiddenKey|shared/)
  expect(read('profile').values['profile.desc']).toContain(asset.name)
  const context = { db, card, chat }
  expect(assetPath(context, 'assets.card.0')).toBe('assets/sample.png')
  expect(() => assetPath(context, 'assets/sample.png')).toThrow()
  for (const target of ['assets.module.0', 'assets.icon']) {
    expect(() => tool('propose_remove', { target })).toThrow()
    expect(() => change(target + '.name', 'other')).toThrow()
  }
  expect(() => tool('propose_add', { kind: 'asset', value: '{}' })).toThrow()
  expect(() => change('assets.card.0.name', ' ')).toThrow()
  change('assets.card.0.name', asset.name + '_alt')
  expect(card.additionalAssets[0][0]).toBe('hiddenKey')
  const undo = await proposals[0].apply()
  expect(card.additionalAssets[0]).toEqual(['hiddenKey_alt', 'assets/sample.png', 'png'])
  expect(await undo()).toBe(true)
  expect(card.additionalAssets[0][0]).toBe('hiddenKey')
})

it('restores a removed asset and its prompt exclusion while other asset edits follow their targets', async () => {
  const { read, card, proposals, tool, change } = setup()
  card.additionalAssets.push(['second', 'assets/b.png', 'png'])
  card.prebuiltAssetExclude = ['assets/sample.png', 'assets/b.png']
  const original = structuredClone(card.additionalAssets)
  read('assets')
  tool('propose_remove', { target: 'assets.card.0' })
  change('assets.card.1.name', 'other')
  expect(proposals[0].before).toBe('hiddenKey')
  expect(card.additionalAssets).toEqual(original)
  const restore = await proposals[0].apply()
  const undoRename = await proposals[1].apply()
  expect(card.additionalAssets).toEqual([['other', 'assets/b.png', 'png']])
  expect(card.prebuiltAssetExclude).toEqual(['assets/b.png'])
  expect(await restore()).toBe(true)
  expect(await undoRename()).toBe(true)
  expect(card.additionalAssets).toEqual(original)
  expect(card.prebuiltAssetExclude).toEqual(['assets/sample.png', 'assets/b.png'])
  card.additionalAssets[0][0] = 'manual'
  expect(await proposals[0].apply()).toBeNull()
  card.additionalAssets[1] = ['second', 'assets/new.png', 'png']
  expect(await proposals[1].apply()).toBeNull()
})

it('adds and removes only listed card or local items after review, restoring placeholders', async () => {
  const session = new MaskSession(allow)
  const { read, tool, card, chat, dirty, proposals } = setup(session)
  const key = session.value('hiddenKey')
  const add = (kind: string, value: object) => tool('propose_add', { kind, value: JSON.stringify(value) })
  expect(() => tool('propose_remove', { target: 'cbs.card.0' })).toThrow()
  expect(() => add('regex', { in: 'a', out: '⟦V999⟧', type: 'editinput' })).toThrow()
  // These names are shown to Codex, so a placeholder would reveal what it hides.
  for (const kind of ['persona', 'character']) expect(() => add(kind, { name: key })).toThrow(/placeholders/)
  read('lorebook')
  read('cbs')
  add('local_lorebook', { comment: 'note', content: `{{getvar::${key}}}` })
  tool('propose_remove', { target: 'cbs.card.0' })
  tool('propose_remove', { target: 'lorebook.card.0' })
  expect(card.globalLore).toHaveLength(1)
  // An entry edited after its removal was reviewed is kept.
  card.globalLore[0].content = 'edited by hand'
  expect(await proposals[2].apply()).toBeNull()
  card.globalLore[0].content = 'hidden lore'
  const undo = await Promise.all(proposals.map(p => p.apply()))
  expect(undo.every(Boolean)).toBe(true)
  expect(chat.localLore[1]).toMatchObject({ content: '{{getvar::hiddenKey}}', mode: 'normal' })
  expect(dirty).toHaveBeenCalledOnce()
  expect([card.globalLore, card.customscript]).toEqual([[], []])
  expect(await proposals[2].apply()).toBeNull()
  // Undoing in reverse order puts every item back where it was.
  for (const revert of undo.reverse()) expect(await revert()).toBe(true)
  expect(card.globalLore).toHaveLength(1)
  expect(card.customscript).toHaveLength(1)
  expect(chat.localLore).toHaveLength(1)
})

it('removes several greetings in any order, refusing when a shifted one is ambiguous', async () => {
  const { read, tool, card, proposals } = setup()
  card.alternateGreetings = ['one', 'two', 'three']
  read('profile')
  for (const n of [0, 1]) tool('propose_remove', { target: 'profile.alternateGreetings.' + n })
  const undo = []
  for (const proposal of proposals) undo.push(await proposal.apply())
  expect(card.alternateGreetings).toEqual(['three'])
  for (const revert of undo.reverse()) expect(await revert()).toBe(true)
  expect(card.alternateGreetings).toEqual(['one', 'two', 'three'])
  card.alternateGreetings = ['two', 'x', 'two']
  expect(await proposals[1].apply()).toBeNull()
  // An identical neighbour is not the reviewed one, even once it is the only one left.
  card.alternateGreetings = ['same', 'same']
  read('profile')
  tool('propose_remove', { target: 'profile.alternateGreetings.1' })
  card.alternateGreetings[1] = 'edited'
  expect(await proposals[2].apply()).toBeNull()
  expect(card.alternateGreetings).toEqual(['same', 'edited'])
})

it('applies and undoes edits of items that approved removals shifted', async () => {
  const { read, tool, change, card, proposals } = setup()
  card.alternateGreetings = ['one', 'two', 'three']
  card.globalLore = ['a', 'b', 'c'].map(content => ({ content })) as typeof card.globalLore
  read('profile')
  read('lorebook')
  tool('propose_remove', { target: 'profile.alternateGreetings.0' })
  tool('propose_remove', { target: 'lorebook.card.0' })
  change('profile.alternateGreetings.1', 'TWO')
  change('lorebook.card.1.content', 'B')
  const state = () => [...card.alternateGreetings, ...card.globalLore.map(entry => entry.content)]
  const undo = []
  for (const proposal of proposals) undo.push(await proposal.apply())
  expect(state()).toEqual(['TWO', 'three', 'B', 'c'])
  // Undoing the removals first shifts the edited items back.
  for (const revert of undo) expect(await revert()).toBe(true)
  expect(state()).toEqual(['one', 'two', 'three', 'a', 'b', 'c'])
  // Removals can be undone in any order, even when every item is gone.
  const orders = [
    [0, 1],
    [1, 0],
    [0, 1, 2],
    [2, 0, 1],
  ]
  for (const order of orders) {
    card.alternateGreetings = ['one', 'two', 'three']
    read('profile')
    for (const n of [...order].sort()) tool('propose_remove', { target: 'profile.alternateGreetings.' + n })
    const undos = []
    for (const proposal of proposals.slice(-order.length)) undos.push(await proposal.apply())
    for (const n of order) expect(await undos[n]()).toBe(true)
    expect(card.alternateGreetings).toEqual(['one', 'two', 'three'])
  }
  // After an edit duplicated a text and a removal shifted both, neither can be told apart.
  card.alternateGreetings = ['a', 'b', 'c']
  read('profile')
  change('profile.alternateGreetings.1', 'c')
  tool('propose_remove', { target: 'profile.alternateGreetings.0' })
  const undoDuplicate = await proposals.at(-2).apply()
  await proposals.at(-1).apply()
  expect(await undoDuplicate()).toBe(false)
  expect(card.alternateGreetings).toEqual(['c', 'c'])
  // Undoing a removal can bring back a text identical to an edited one.
  card.alternateGreetings = ['one', 'two']
  read('profile')
  tool('propose_remove', { target: 'profile.alternateGreetings.0' })
  change('profile.alternateGreetings.1', 'one')
  const [undoRemoval, undoEdit] = [await proposals.at(-2).apply(), await proposals.at(-1).apply()]
  expect(await undoRemoval()).toBe(true)
  expect(await undoEdit()).toBe(false)
  expect(card.alternateGreetings).toEqual(['one', 'one'])
  card.alternateGreetings = ['one', 'two', 'three']
  // An edit that made two greetings identical cannot be undone on the other one.
  read('profile')
  change('profile.alternateGreetings.0', 'three')
  const revert = await proposals.at(-1).apply()
  card.alternateGreetings[0] = 'manual'
  expect(await revert()).toBe(false)
  expect(card.alternateGreetings).toEqual(['manual', 'two', 'three'])
})

it('applies and undoes every kind of list and field change after reloads', async () => {
  const { read, tool, change, card, chat, db, save, load } = setup()
  const lore = ['a', 'b', 'c', 'd'].map(content => ({ comment: 'same', content, insertorder: 100 }))
  card.globalLore = structuredClone(lore) as typeof card.globalLore
  card.alternateGreetings = ['one', 'two', 'three']
  chat.scriptstate = { $count: 1 }
  card.prebuiltAssetExclude = ['assets/sample.png']
  Object.assign(db, { selectedPersona: 0, personas: [{ id: 'p', name: 'p', personaPrompt: '', note: '' }] })
  for (const section of ['lorebook', 'profile', 'chat', 'assets', 'lua', 'settings', 'cbs']) read(section)
  const state = () => structuredClone([card, chat, db])
  const before = state()
  tool('propose_remove', { target: 'lorebook.card.0' })
  tool('propose_remove', { target: 'lorebook.card.2' })
  // Two edits of one entry, whose contents the first of them changes.
  change('lorebook.card.1.comment', 'renamed')
  change('lorebook.card.1.content', 'B')
  // Same value on every entry, so only the entry itself tells them apart.
  change('lorebook.card.3.insertorder', '7')
  tool('propose_remove', { target: 'profile.alternateGreetings.0' })
  change('profile.alternateGreetings.2', 'THREE')
  change('chat.var.0.value', '2')
  change('settings.retries', '5')
  change('lua.module.0.0.code', 'local hiddenKey = 3')
  tool('propose_remove', { target: 'cbs.card.0' })
  tool('propose_remove', { target: 'assets.card.0' })
  const add = (kind: string, value: object) => tool('propose_add', { kind, value: JSON.stringify(value) })
  add('local_lorebook', { content: 'new' })
  add('greeting', { text: 'four' })
  add('persona', { name: 'q' })
  add('variable', { name: 'fresh', value: true })
  const pending = load(save())
  for (const proposal of pending) {
    locateProposals(pending)
    expect(await proposal.apply(), proposal.target).toBeTypeOf('function')
    proposal.status = 'applied'
  }
  expect(card.globalLore).toEqual([
    { ...lore[1], comment: 'renamed', content: 'B' },
    { ...lore[3], insertorder: 7 },
  ])
  expect(card.alternateGreetings).toEqual(['two', 'THREE', 'four'])
  expect([card.additionalAssets, card.prebuiltAssetExclude, card.customscript]).toEqual([[], [], []])
  expect([chat.scriptstate, db.requestRetrys, db.personas.length]).toEqual([{ $count: 2, $fresh: true }, 5, 2])
  const applied = load(save(pending))
  for (const proposal of applied.reverse()) {
    locateProposals(applied)
    expect(await proposal.revert(), proposal.target).toBe(true)
  }
  expect(state()).toEqual(before)
})

it('leaves a loaded change alone when its target changed or cannot be told apart', async () => {
  const { read, change, card, save, load } = setup()
  const entry = { comment: '', content: 'same', insertorder: 100 }
  card.globalLore = [entry, entry, { ...entry, content: 'other' }].map(item => ({ ...item })) as typeof card.globalLore
  read('lorebook')
  change('lorebook.card.1.insertorder', '1')
  change('lorebook.card.2.insertorder', '2')
  const saved = save()
  card.globalLore = structuredClone(card.globalLore)
  // The first two are the same, so once they moved either could be meant.
  const added = ['x', 'y'].map(content => ({ ...entry, content }))
  card.globalLore.unshift(...(added as typeof card.globalLore))
  card.globalLore[4].content = 'edited'
  for (const proposal of load(saved)) expect(await proposal.apply()).toBeNull()
  expect(card.globalLore.map(item => item.insertorder)).toEqual([100, 100, 100, 100, 100])
})

it('applies a loaded prompt edit only to its own preset, not to a copy of it', async () => {
  const { read, change, db, save, load } = setup()
  const template = () => [{ type: 'plain', text: 'same' }] as Database['promptTemplate']
  Object.assign(db, {
    activePromptPresetId: 'a',
    botPresets: [{ id: 'a' }, { id: 'copy' }],
    promptTemplate: template(),
  })
  read('prompt')
  change('prompt.0.text', 'edited')
  const saved = save()
  Object.assign(db, { activePromptPresetId: 'copy', promptTemplate: template() })
  const [proposal] = load(saved)
  expect(await proposal.apply()).toBeNull()
  Object.assign(db, { activePromptPresetId: 'a', promptTemplate: template() })
  expect(await proposal.apply()).toBeTypeOf('function')
  expect(db.promptTemplate).toMatchObject([{ text: 'edited' }])
})

it('shows a regex with several types as one script and keeps its records together', async () => {
  const { read, change, tool, card, proposals, save, load } = setup()
  const script = { comment: 'x', in: 'a', out: 'b', flag: '', ableFlag: false }
  const other = { ...script, comment: 'other', type: 'editinput' }
  const stored = () => card.customscript.map(({ comment, in: pattern, type }) => [comment, pattern, type].join(' '))
  card.customscript = [{ ...script, type: 'editinput' }, { ...script, type: 'editdisplay' }, other]
  const original = stored()
  const { values } = read('cbs')
  expect(Object.keys(values).filter(key => key.endsWith('.type'))).toEqual(['cbs.card.0.type', 'cbs.card.2.type'])
  expect(values['cbs.card.0.type']).toBe('editinput,editdisplay')
  for (const type of ['editinput,nope', 'editinput,disabled', '']) {
    expect(() => change('cbs.card.0.type', type)).toThrow(/one or more/)
  }
  change('cbs.card.0.in', 'c')
  change('cbs.card.0.type', 'editoutput, editinput')
  const undo = [await proposals[0].apply(), await proposals[1].apply()]
  expect(stored()).toEqual(['x c editinput', 'x c editoutput', 'other a editinput'])
  for (const revert of undo.reverse()) expect(await revert()).toBe(true)
  expect(stored()).toEqual(original)
  read('cbs')
  tool('propose_remove', { target: 'cbs.card.0' })
  tool('propose_add', { kind: 'regex', value: JSON.stringify({ ...script, in: 'new', type: 'edittrans,editoutput' }) })
  for (const at of [2, 3]) expect(await proposals[at].apply()).toBeTypeOf('function')
  expect(stored()).toEqual(['other a editinput', 'x new editoutput', 'x new edittrans'])
  // The same goes for undoing after a reload.
  proposals.slice(2).forEach(proposal => (proposal.status = 'applied'))
  const [, , removal, addition] = load(save())
  expect(await addition.revert()).toBe(true)
  expect(await removal.revert()).toBe(true)
  expect(stored()).toEqual(original)
  // Records apart from each other return to where they were.
  card.customscript = [card.customscript[0], other, card.customscript[1]]
  const apart = stored()
  read('cbs')
  tool('propose_remove', { target: 'cbs.card.0' })
  const undoRemoval = await proposals.at(-1).apply()
  expect(stored()).toEqual(['other a editinput'])
  expect(await undoRemoval()).toBe(true)
  expect(stored()).toEqual(apart)
})

it('never takes an identical item for the one it changed', async () => {
  const { read, tool, card, proposals } = setup()
  const script = (comment: string) => ({ comment, in: 'a', out: '', type: 'editinput', flag: '', ableFlag: false })
  card.customscript = ['x', 'y', 'x', 'z'].map(script)
  read('cbs')
  tool('propose_remove', { target: 'cbs.card.3' })
  const undoRemoval = await proposals[0].apply()
  expect(await undoRemoval()).toBe(true)
  expect(card.customscript.map(item => item.comment)).toEqual(['x', 'y', 'x', 'z'])
  tool('propose_add', { kind: 'regex', value: JSON.stringify(script('x')) })
  const undoAddition = await proposals[1].apply()
  card.customscript.pop()
  expect(await undoAddition()).toBe(false)
  expect(card.customscript).toHaveLength(4)
})

it('keeps a persona edit on its persona when another one is selected', async () => {
  const { read, db, change, proposals } = setup()
  const personas = ['a', 'b'].map(id => ({ id, name: id, personaPrompt: 'same', note: '' }))
  Object.assign(db, { username: 'a', personaPrompt: 'same', userNote: '', selectedPersona: 0, personas })
  read('persona')
  change('persona.0.prompt', 'edited')
  db.selectedPersona = 1
  await proposals[0].apply()
  expect([db.personaPrompt, ...db.personas.map(persona => persona.personaPrompt)]).toEqual(['same', 'edited', 'same'])
})

it('edits the selected persona through its live copy and never deletes it', async () => {
  const { read, db, chat, tool, change, proposals } = setup()
  Object.assign(db, {
    username: 'live name',
    personaPrompt: 'live prompt',
    userNote: '',
    selectedPersona: 0,
    personas: [
      { id: 'a', name: 'stale', personaPrompt: 'stale', note: '' },
      { id: 'b', name: 'bound', personaPrompt: 'bound prompt', note: '' },
    ],
  })
  chat.bindedPersona = 'b'
  const persona = read('persona')
  expect(persona.values).toMatchObject({ 'persona.0.name': 'live name', 'persona.1.prompt': 'bound prompt' })
  expect(persona.info).toEqual([
    { prefix: 'persona.0', selected: true, bound: false },
    { prefix: 'persona.1', selected: false, bound: true },
  ])
  expect(() => tool('propose_remove', { target: 'persona.0' })).toThrow()
  change('persona.0.prompt', 'edited prompt')
  await proposals[0].apply()
  expect([db.personaPrompt, db.personas[0].personaPrompt]).toEqual(['edited prompt', 'edited prompt'])
  // Deleting an earlier persona keeps the same one selected.
  db.selectedPersona = 1
  read('persona')
  tool('propose_remove', { target: 'persona.0' })
  const undo = await proposals[1].apply()
  expect([db.personas.length, db.selectedPersona]).toEqual([1, 0])
  await undo()
  expect([db.personas[0].id, db.selectedPersona]).toEqual(['a', 1])
})

it('adds or returns a persona once when branched conversations share the proposal', async () => {
  const { read, tool, db, proposals, save, load } = setup()
  Object.assign(db, {
    selectedPersona: 0,
    personas: ['a', 'b'].map(id => ({ id, name: id })),
  })
  tool('propose_add', { kind: 'persona', value: JSON.stringify({ name: 'c' }) })
  const added = save()
  expect(await load(added)[0].apply()).toBeTypeOf('function')
  expect(await load(added)[0].apply()).toBeNull()
  expect(db.personas.map(persona => persona.name)).toEqual(['a', 'b', 'c'])
  read('persona')
  tool('propose_remove', { target: 'persona.1' })
  await proposals[1].apply()
  proposals[1].status = 'applied'
  const removed = save([proposals[1]])
  expect(await load(removed)[0].revert()).toBe(true)
  expect(await load(removed)[0].revert()).toBe(false)
  expect(db.personas.map(persona => persona.name)).toEqual(['a', 'b', 'c'])
})

it('patches only exact, unique text in the masked field', () => {
  const session = new MaskSession(allow)
  const { read, tool, card, proposals } = setup(session)
  const shown = read('profile').values['profile.desc']
  const key = session.value('hiddenKey')
  const patch = (edits: object[]) => tool('propose_patch', { target: 'profile.desc', edits })
  expect(() => patch([{ find: 'absent', replace: 'x' }])).toThrow(/not found/)
  expect(() => patch([{ find: '{', replace: 'x' }])).toThrow(/not unique/)
  patch([{ find: `{{getvar::${key}}}`, replace: `{{getvar::${key}}} ok` }])
  expect(proposals[0].after).toBe(card.desc + ' ok')
  expect(shown).not.toContain('hiddenKey')
})

it('links chat variable names to CBS but masks each stored value in full', () => {
  const session = new MaskSession(allow)
  const { read, chat, card, search, change } = setup(session)
  chat.scriptstate = { $hiddenKey: 'draft\n{{getvar::secret}}', $score: 42, flag: false, $text: '123' }
  card.defaultVariables = 'hiddenKey=initial\r\nscore=42'
  const { info, values } = read('chat')
  expect(info.map(item => item.type)).toEqual(['string', 'number', 'boolean', 'string'])
  expect(change('chat.var.1.value', '42')).toBe(change('chat.var.1.value', '43'))
  const profile = read('profile').values
  expect(profile['profile.desc']).toContain('{{getvar::' + info[0].name + '}}')
  expect(profile['profile.defaultVariables']).toBe(
    info[0].name + '=' + session.name('initial') + '\r\n' + info[1].name + '=' + values['chat.var.1.value'],
  )
  Object.values(chat.scriptstate).forEach((value, i) => {
    expect(values['chat.var.' + i + '.value']).toBe(session.name(String(value)))
  })
  expect(search('getvar')).not.toContain('chat.var.0.value')
})

it('edits room data only while that room is open and not replying', async () => {
  const { read, change, chat, dirty, proposals } = setup()
  chat.scriptstate = { mood: 'calm' }
  expect(read('chat').info).toEqual([{ prefix: 'chat.var.0', name: 'mood', type: 'string' }])
  change('chat.var.0.value', 'tense')
  chat.isStreaming = true
  expect(await proposals[0].apply()).toBeNull()
  chat.isStreaming = false
  await proposals[0].apply()
  expect(chat.scriptstate.mood).toBe('tense')
  expect(dirty).toHaveBeenCalledOnce()
})

it('links new variables to CBS and keeps later changes on undo', async () => {
  const session = new MaskSession(allow)
  const { tool, read, chat, proposals } = setup(session)
  const name = session.value('hiddenKey')
  tool('propose_add', { kind: 'variable', value: JSON.stringify({ name, value: 2 }) })
  const undo = await proposals[0].apply()
  expect(resolveChatVar(chat, 'hiddenKey', () => [])).toBe('2')
  expect(read('chat').info[0].name).toBe(name)
  tool('propose_remove', { target: 'chat.var.0' })
  const restore = await proposals[1].apply()
  expect(await undo()).toBe(false)
  expect(await restore()).toBe(true)
  expect(await undo()).toBe(true)
  expect(chat.scriptstate).toEqual({})
})

it('searches what Codex would read and lets found fields be patched', () => {
  const session = new MaskSession(allow)
  const { tool, proposals, card, search } = setup(session)
  expect(search('hidden')).toEqual([])
  const key = session.value('hiddenKey')
  expect(search(`getvar::${key}`)).toEqual(expect.arrayContaining(['profile.desc', 'cbs.card.0.out']))
  tool('propose_patch', { target: 'cbs.card.0.out', edits: [{ find: '}}', replace: '}}!' }] })
  expect(proposals[0].after).toBe(card.customscript[0].out + '!')
})

it('edits a masked display script without changing hidden literals, selectors or capture names', async () => {
  const { card, read, tool, search, proposals } = setup(new MaskSession(allow))
  const script = card.customscript[0]
  const pattern = '^\\[Orchid\\]\\s*(?<amount>\\d{1,3})\\s+\\k<amount>$'
  const html =
    '<div class="panel bold" title="hidden > label"><progress value="{{getvar::level}}" max="10"></progress>$<amount> $1</div>'
  const css = '.panel:hover { display: grid; gap: 2px; background: url(hidden.png) }'
  Object.assign(script, { in: pattern, out: html, flag: '<order 2,cbs,repeat_back>gi', ableFlag: true })
  card.backgroundCSS = css
  const values = read('cbs').values
  const shown = values['cbs.card.0.out']
  const style = read('profile').values['profile.backgroundCSS']
  const selector = shown.match(/class="(⟦V\d+⟧) /)[1]
  const capture = shown.match(/\$<(⟦V\d+⟧)>/)[1]
  expect(shown).toContain('<progress value="{{getvar::')
  expect(shown).toContain('$1</div>')
  expect(style).toContain('.' + selector + ':hover { display: grid; gap: 2px;')
  expect(values['cbs.card.0.in']).toContain('\\]\\s*(?<' + capture + '>\\d{1,3})\\s+\\k<' + capture + '>$')
  expect(values['cbs.card.0.flag']).toBe(script.flag)
  expect(JSON.stringify({ values, style })).not.toMatch(/Orchid|amount|panel|bold|hidden|level/)
  expect(search('panel')).toEqual([])
  for (const [target, find, replace] of [
    ['cbs.card.0.out', 'max="10"', 'max="20"'],
    ['cbs.card.0.in', '{1,3}', '{1,4}'],
    ['profile.backgroundCSS', '2px', '4px'],
  ]) {
    tool('propose_patch', { target, edits: [{ find, replace }] })
  }
  for (const proposal of proposals) expect(await proposal.apply()).toBeTypeOf('function')
  expect(script.out).toBe(html.replace('10', '20'))
  expect(script.in).toBe(pattern.replace('{1,3}', '{1,4}'))
  expect(card.backgroundCSS).toBe(css.replace('2px', '4px'))
})

it('audits braces, regex patterns, asset names and unreachable lorebook entries', () => {
  const session = new MaskSession(allow)
  const { tool, card, read } = setup(session)
  card.desc += ' {{// a comment}} {{img::present}} {{img::42}} {{#if 1}}'
  card.customscript.push({
    comment: '',
    in: 'hidden pattern(',
    out: '',
    type: 'editinput',
    ableFlag: true,
    flag: '<order 2>gi',
  })
  const pattern = read('cbs').values['cbs.card.1.in']
  card.globalLore.push({
    key: '',
    secondkey: '',
    comment: '',
    content: 'x',
    mode: 'normal',
    insertorder: 100,
    alwaysActive: false,
    selective: false,
    folder: 'gone',
  })
  const findings = JSON.parse(tool('audit_card', {})).findings
  expect(findings).toEqual(
    expect.arrayContaining([
      { level: 'error', key: 'profile.desc', issue: 'opens 1 CBS blocks but closes 0' },
      { level: 'warn', key: 'profile.desc', issue: `references a missing asset ${session.name('42')}` },
      { level: 'error', key: 'cbs.card.1.in', issue: pattern + ' — Unterminated group' },
      { level: 'warn', key: 'lorebook.card.1', issue: 'is in a folder that no longer exists' },
      { level: 'warn', key: 'lorebook.card.1', issue: 'has no keys and is not always active, so it never activates' },
    ]),
  )
  expect(findings).toHaveLength(5)
})
