import { requestModelPresetData } from '../process/request/request'
import type { Chat, Database } from '../storage/database.svelte'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import {
  assistantState,
  branchSession,
  regenerate,
  sendTurn,
  resetConversation,
  updateProposals,
  selectProvider,
  openSessions,
  generateImage,
  resumeSession,
  deleteSession,
  type Turn,
} from './assistantClient.svelte'
import { targetName } from './context'
import { listSessions, type SessionInfo } from './sessions'
import type { StoredMask } from './structureMask'
import { language } from 'src/lang'
import { forageStorage } from '../storage/client'
import { deleteMessages, editMessageWithUndo } from '../chatUndo'
import { generateImageThroughWorkflow } from '../process/revenant/workflow/imageWorkflow'
import { getInlayAssetBlob, getInlayMeta } from '../process/files/inlays'

vi.mock('../process/files/inlays', () => ({
  getInlayAssetBlob: vi.fn(async () => ({ type: 'image', data: new Blob([new Uint8Array([255, 216, 255])]) })),
  getInlayMeta: vi.fn(async () => ({
    chatId: 'private',
    imageGeneration: { prompt: 'sunset', negativePrompt: 'rain', seed: 0 },
  })),
}))
vi.mock('../process/request/request', () => ({ requestModelPresetData: vi.fn() }))
vi.mock('../process/request/shared', () => ({ collectStreamingText: vi.fn() }))
vi.mock('../stores.svelte', () => ({
  invalidateDisplay: vi.fn(),
  createSimpleCharacter: vi.fn(),
  DBState: { db: { translateBeforeHTMLFormatting: true } },
}))
vi.mock('../chatUndo', () => ({
  editMessageWithUndo: vi.fn((_card, _chat, message, data) => {
    message.data = data
  }),
  deleteMessages: vi.fn(),
}))
vi.mock('../process/revenant/workflow/imageWorkflow', () => ({
  generateImageThroughWorkflow: vi.fn(async () => '{{inlayed::sample}}'),
}))
const hydrate = vi.hoisted(() => vi.fn(async (owner: { chats: object[] }, index: number) => owner.chats[index]))
vi.mock('../storage/chatStorage', () => ({ ensureChatHydrated: hydrate }))
vi.mock('../storage/chatWorkingCopy', () => ({ markChatWorkingCopyDirty: vi.fn() }))
vi.mock('../storage/databaseSave.svelte', () => ({ requestImmediateSave: vi.fn(async () => {}) }))

vi.mock('./settingsAccess', () => ({ listSettings: () => [], describeScreen: () => 'Chat' }))
const preview = vi.hoisted(() => vi.fn((_card, args) => args.text))
vi.mock('./runtimeTools', () => ({ previewText: preview, assetChecker: () => () => true }))
const cache = vi.hoisted(() => new Map<string, string>())
vi.mock('../process/scripts', () => ({ parseChatDisplayMessage: (text: string) => text }))
vi.mock('../parser/parser', () => ({ ParseMarkdown: vi.fn() }))
vi.mock('../translator/translationCache', () => ({
  getLLMCache: async (key: string) => cache.get(key) ?? null,
  setLLMCache: async (key: string, text: string) => cache.set(key, text),
  deleteLLMCache: async (key: string) => cache.delete(key),
}))
vi.mock('../process/models/modelString', () => ({
  getModelPresetMetadata: (preset: { vision: boolean }) => ({ vision: preset.vision }),
}))
// Sessions are saved to an in-memory folder; every other request is a scripted chat reply.
type SavedSession = SessionInfo & { turns: Turn[]; mask: StoredMask | null }
const { chat, saved, clock } = vi.hoisted(() => ({
  chat: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  saved: new Map<string, SavedSession>(),
  clock: { now: 0 },
}))
vi.mock('../storage/client', () => ({
  forageStorage: {
    createAuth: async () => 'test-token',
    fetchBookmarkCatalog: vi.fn(async () => ({ revision: 1, entries: [] })),
    putBookmark: vi.fn(async entry => ({ revision: 2, entries: [{ ...entry, customName: entry.name, tagIds: [] }] })),
    patchBookmark: vi.fn(async (entry, patch) => ({
      revision: 3,
      entries: [{ ...entry, ...patch, customName: patch.name, tagIds: [] }],
    })),
    authFetch: async (url: string, init: RequestInit = {}) => {
      if (!url.startsWith('/api/assistant/sessions')) return chat(url, init)
      const { pathname, searchParams } = new URL(url, 'http://x')
      const id = pathname.split('/')[4]
      if (!id) {
        const infos = [...saved.values()].map(({ turns: _turns, mask: _mask, ...info }) => info)
        return Response.json(infos.sort((a, b) => b.savedAt - a.savedAt))
      }
      const current = saved.get(id)
      if (!init.method) return current ? Response.json(current) : new Response(null, { status: 404 })
      if (init.method === 'DELETE') {
        saved.delete(id)
        return new Response(null, { status: 204 })
      }
      const revision = current?.revision ?? 0
      if (Number(searchParams.get('revision')) !== revision) return new Response(null, { status: 409 })
      saved.set(id, { ...JSON.parse(String(init.body)), id, revision: revision + 1, savedAt: ++clock.now })
      return Response.json({ revision: revision + 1 })
    },
  },
}))
const makeDb = () => ({
  translatorType: 'llm',
  characters: [] as object[],
  modules: [
    {
      name: 'Illustration',
      imageTagBundleLorebookId: 'sample',
      lorebook: [
        {
          extentions: { risu_imageTagBundleId: 'sample' },
          content: '### Dusk\norange sky, sunset\n### Blur\nout of focus',
        },
      ],
    },
  ] as object[],
  assistantModelPresetId: 'selected',
  imageStylePresetId: '',
  imageGenerationPresetId: 0,
  imageGenerationPresets: [
    { id: 'current', settings: { sdProvider: 'comfyui', NAIImgModel: '' } },
    { id: 'bound', settings: { sdProvider: 'novelai', NAIImgModel: 'nai-diffusion-5-curated' } },
  ],
  imageReferencePresets: [
    { id: 'enabled', name: 'Enabled', mode: 'reference', preciseReferences: [{ id: 'a', useCharacterImage: true }] },
    { id: 'pose', name: 'Pose', mode: 'reference', preciseReferences: [{ id: 'b', useCharacterImage: true }] },
    { id: 'mood', name: 'Mood', mode: 'vibe', vibeReferences: [] },
  ],
  imageReferencePresetIds: ['enabled'],
  modelPresets: [
    { id: 'other', vision: true },
    { id: 'selected', vision: false },
  ],
})
const description = 'synthetic words {{getvar::secret}}'
let db: ReturnType<typeof makeDb>
let card: { chaId: string; desc: string; chats: object[] }
let currentChat: object | undefined
vi.mock('../storage/database.svelte', () => ({
  getDatabase: () => db,
  getCurrentCharacter: () => card,
  getCurrentChat: () => currentChat,
}))
vi.mock('../cbs', () => ({ getCBSDefinitions: () => [{ name: 'getvar' }] }))
vi.mock('../process/luaCore', () => ({ registerLuaCoreApis: vi.fn(), registerLuaEffectApis: vi.fn() }))
vi.mock('../process/revenant/postprocess/luaWrapper', () => ({ wrapRevenantLua: () => '' }))

function openRoom(room: { id?: string; message: object[] }) {
  room.id ??= 'room'
  currentChat = room
  card.chats = [room, ...card.chats.filter(other => (other as Chat).id !== room.id)]
}

beforeEach(async ({ task }) => {
  db = makeDb()
  card = { chaId: task.id, desc: description, chats: [] }
  currentChat = undefined
  // Once every session is stored, an empty store drops them all, like deleting them on another device.
  await openSessions()
  saved.clear()
  await openSessions()
  cache.clear()
  selectProvider('codex')
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function stream(event: object) {
  return new Response(JSON.stringify(event) + '\n{"type":"done"}\n')
}

const lastRequest = () => String(chat.mock.calls.at(-1)[1].body)

function call(name: string, args: object, id = name) {
  chat.mockResolvedValueOnce(stream({ type: 'call', name, call_id: id, arguments: JSON.stringify(args) }))
}

async function askAboutProfile(question = 'masked request') {
  call('list', { section: 'profile', offset: 0 }, 'read1')
  chat.mockImplementationOnce(async (_, init) => {
    const { output } = JSON.parse(String(init.body)).input.at(-1)
    return stream({ type: 'delta', text: JSON.parse(output).values['profile.desc'] })
  })
  await sendTurn(question, 'model')
}

async function echoMaskedReply() {
  chat.mockImplementationOnce(async (_, init) =>
    stream({ type: 'delta', text: JSON.parse(String(init.body)).input[2].content }),
  )
  await sendTurn('follow up', 'model')
  expect(lastRequest()).not.toMatch(/synthetic|secret/)
  const { input } = JSON.parse(lastRequest())
  // The earlier read comes back masked, ahead of the answer it led to.
  expect(input[1]).toMatchObject({ type: 'inspection', call_id: 'read1', name: 'list' })
  expect(input[2].content).toMatch(/⟦T\d+⟧/)
  expect(assistantState.turns.at(-1).shown).toBe(description)
}

it('continues a tool call with masked data and restores the answer only on the device', async () => {
  const question = '  local example = "test literal"\n{{getvar::testName}}  '
  await askAboutProfile(question)
  const [user, inspection] = JSON.parse(lastRequest()).input
  expect(user.content).toBe(question)
  expect(inspection).toMatchObject({ type: 'inspection', call_id: 'read1' })
  expect(inspection.output).not.toMatch(/synthetic|secret/)
  expect(assistantState.turns.at(-1)).toMatchObject({ reads: ['profile'], shown: description })
  await echoMaskedReply()
})

it('keeps what was read for later questions until the calls outgrow the limit', async () => {
  await askAboutProfile()
  call('propose_edit', { target: 'profile.desc', value: 'revised' })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'pending' }))
  await sendTurn('change it', 'model')
  expect(assistantState.turns.at(-1).proposals).toMatchObject([{ target: 'profile.desc', after: 'revised' }])
  assistantState.turns[1].calls[0].output = 'x'.repeat(100_000)
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'done' }))
  await sendTurn('thanks', 'model')
  const inspections = JSON.parse(lastRequest()).input.filter(item => item.type === 'inspection')
  expect(inspections.map(item => item.name)).toEqual(['propose_edit'])
})

it('updates the usage after each reply and clears it when the lookup fails', async () => {
  assistantState.status = { connected: true, planUsage: true, email: null, pendingLogin: null }
  onTestFinished(() => {
    assistantState.status = null
    assistantState.usage = []
  })
  const usage = [{ remaining: 62, minutes: 300, resetsAt: 0 }]
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' })).mockResolvedValueOnce(Response.json(usage))
  await sendTurn('question', 'model')
  await expect.poll(() => assistantState.usage).toEqual(usage)
  chat
    .mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
    .mockResolvedValueOnce(Response.json({}, { status: 502 }))
  await sendTurn('question', 'model')
  await expect.poll(() => assistantState.usage).toEqual([])
})

it('offers local message actions without returning text, IDs or summaries to Codex', async () => {
  Object.assign(db, { hypaV3: true, hypaV3Presets: [{}], hypaV3PresetId: 0, translator: 'en' })
  const message = [0, 1, 2].map(i => ({ chatId: 'private-id-' + i, data: 'private', role: 'char' }))
  const current = { message, hypaV3Data: { summaries: [{ text: 'private', chatMemos: [message[0].chatId] }] } }
  openRoom(current)
  call('list', { section: 'message_index', offset: 0 })
  for (const [action, start, end] of [
    ['summarize', 0, 1],
    ['summarize', 2, 1],
    ['jump', 1, 2],
    ['translate', 0, 3],
    ['summarize', 1, 2],
    ['translate', 0, 1],
    ['requestLog', 2, 2],
  ]) {
    call('propose_message_action', { action, start, end })
  }
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'pending' }))
  await sendTurn('review', 'test')
  expect(lastRequest()).not.toContain('private')
  const actions = assistantState.turns.at(-1).actions
  expect(actions.map(item => item.action)).toEqual(['summarize', 'translate', 'requestLog'])
  expect(JSON.stringify(actions)).not.toContain('private')
  const matches = () => actions[0].matches(current as Chat, db as unknown as Database)
  expect(matches()).toBe(true)
  current.hypaV3Data.summaries[0].chatMemos.push(message[1].chatId)
  expect(matches()).toBe(false)
  current.hypaV3Data.summaries[0].chatMemos.pop()
  message.reverse()
  expect(matches()).toBe(false)
})

it('copies only selected room state locally and refuses to undo over a later edit', async () => {
  const target = { id: 'a', message: [{ data: 'unchanged' }], note: 'old', scriptstate: { count: 1 } }
  const source = { id: 'b', message: [{ data: 'private' }], note: 'private', scriptstate: { count: 2 } }
  card.chats.push(source)
  openRoom(target)
  call('list', { section: 'rooms', offset: 0 })
  call('propose_import_chat', { source: 1, fields: ['message'] })
  call('propose_import_chat', { source: 1, fields: ['scriptstate'] })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'pending' }))
  await sendTurn('continue', 'test')
  expect(lastRequest()).not.toMatch(/private|unchanged|count/)
  const proposals = assistantState.turns.at(-1).proposals
  expect(proposals).toHaveLength(1)
  expect(target.scriptstate.count).toBe(1)
  await updateProposals(proposals, 'apply')
  expect(target).toMatchObject({ message: [{ data: 'unchanged' }], note: 'old', scriptstate: { count: 2 } })
  target.scriptstate.count++
  expect(source.scriptstate.count).toBe(2)
  await updateProposals(proposals, 'revert')
  expect(target.scriptstate.count).toBe(3)
  target.scriptstate.count--
  await updateProposals(proposals, 'revert')
  expect(target.scriptstate.count).toBe(1)
})

it('lets Codex propose a bookmark by message number without seeing its contents', async () => {
  openRoom({ message: [{ role: 'char', chatId: 'private-id', data: 'private-text' }] })
  call('list', { section: 'message_index', offset: 0 })
  call('propose_add', { kind: 'bookmark', value: JSON.stringify({ index: 0, name: 'Start' }) })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'pending' }))
  await sendTurn('mark', 'test')
  expect(lastRequest()).not.toContain('private')
  expect(forageStorage.putBookmark).not.toHaveBeenCalled()
  await updateProposals(assistantState.turns.at(-1).proposals, 'apply')
  expect(forageStorage.putBookmark).toHaveBeenCalledWith({
    characterId: card.chaId,
    chatId: 'room',
    messageId: 'private-id',
    name: 'Start',
  })
  call('list', { section: 'bookmarks', offset: 0 })
  call('propose_edit', { target: 'bookmarks.0.name', value: 'Revised' })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'pending' }))
  await sendTurn('rename', 'test')
  expect(lastRequest()).not.toContain('private')
  // Codex wrote the name itself, but reading the bookmark still masks it.
  const read = JSON.parse(lastRequest()).input.find(item => item.arguments?.includes('bookmarks'))
  expect(read.output).not.toContain('Start')
  await updateProposals(assistantState.turns.at(-1).proposals, 'apply')
  expect(forageStorage.patchBookmark).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'private-id' }), {
    name: 'Revised',
  })
})

it('routes raw context and typed input through the selected API preset only', async () => {
  selectProvider('api')
  vi.mocked(requestModelPresetData).mockImplementationOnce(async (arg, selected) => {
    expect(selected).toBe(db.modelPresets[1])
    expect(arg.formated.at(-1).content).toContain('sample code')
    expect(arg.tools.find(tool => tool.name === 'list').inputSchema).toMatchObject({
      properties: { section: { enum: expect.arrayContaining(['history']) } },
    })
    const data = await arg.localToolHandler('list', { section: 'profile', offset: 0 })
    expect(data).toContain('synthetic words')
    return { type: 'success', result: 'raw response' }
  })
  db.assistantModelPresetId = 'missing'
  await sendTurn('no preset', 'unused')
  expect(assistantState.turns).toHaveLength(0)
  db.assistantModelPresetId = 'selected'
  await sendTurn('sample code', '')
  expect(assistantState.turns.at(-1).shown).toBe('raw response')
})

it('applies message proposals to the room they were made for, whichever is open', async () => {
  selectProvider('api')
  const original = { message: [{ chatId: 'sample', role: 'char', data: 'sample reply' }] }
  openRoom(original)
  vi.mocked(requestModelPresetData).mockImplementationOnce(async arg => {
    await arg.localToolHandler('list', { section: 'history', offset: 0 })
    await arg.localToolHandler('propose_edit', { target: 'history.0.data', value: 'updated' })
    await arg.localToolHandler('propose_remove', { target: 'history.0' })
    return { type: 'success', result: 'pending' }
  })
  await sendTurn('review', '')
  const [edit, removal] = assistantState.turns.at(-1).proposals
  // Another room with the same message is open by now.
  const other = { id: 'other', message: structuredClone(original.message) }
  openRoom(other)
  await updateProposals([edit], 'apply')
  expect(editMessageWithUndo).toHaveBeenCalledWith(card, original, original.message[0], 'updated')
  await updateProposals([removal], 'apply')
  expect(removal.status).toBe('stale')
  expect(deleteMessages).not.toHaveBeenCalled()
  expect(other.message[0].data).toBe('sample reply')
})

async function proposeMessageEdits(fields: Record<string, string>) {
  selectProvider('api')
  const message = { role: 'char', data: 'original' }
  openRoom({ message: [message] })
  cache.set('original', 'old translation')
  vi.mocked(requestModelPresetData).mockImplementationOnce(async ({ localToolHandler: call }) => {
    await call('list', { section: 'history', offset: 0 })
    for (const [key, value] of Object.entries(fields)) await call('propose_edit', { target: 'history.0.' + key, value })
    return { type: 'success', result: 'pending' }
  })
  await sendTurn('review', '')
  return { message, proposals: assistantState.turns.at(-1).proposals }
}

it('keeps a newer manual translation when undoing an assistant edit', async () => {
  const { proposals } = await proposeMessageEdits({ translation: 'second' })
  await updateProposals(proposals, 'apply')
  expect(cache.get('original')).toBe('second')
  cache.set('original', 'manual')
  await updateProposals(proposals, 'revert')
  expect(cache.get('original')).toBe('manual')
  expect(proposals[0].error).toBe(true)
})

it.each([
  { data: 'revised', translation: 'new translation' },
  { translation: 'new translation', data: 'revised' },
])('applies and undoes the same message and translation pair in either proposal order (%#)', async fields => {
  const { message, proposals } = await proposeMessageEdits(fields)
  expect(proposals).toHaveLength(1)
  expect(proposals[0]).toMatchObject({
    target: 'history.0.data',
    before: 'original',
    after: 'revised',
    translation: { before: 'old translation', after: 'new translation' },
  })
  expect(cache.has('revised')).toBe(false)
  await updateProposals(proposals, 'apply')
  expect(message.data).toBe('revised')
  expect(cache.get(message.data)).toBe('new translation')
  await updateProposals(proposals, 'revert')
  expect(message.data).toBe('original')
  expect(cache.get(message.data)).toBe('old translation')
})

it('puts back a translation that a paired edit replaced, and removes one it added', async () => {
  const fields = { data: 'revised', translation: 'new translation' }
  for (const existing of ['manual', undefined]) {
    if (existing) cache.set('revised', existing)
    else cache.delete('revised')
    const { proposals } = await proposeMessageEdits(fields)
    await updateProposals(proposals, 'apply')
    expect(cache.get('revised')).toBe('new translation')
    await updateProposals(proposals, 'revert')
    expect(cache.get('revised')).toBe(existing)
  }
})

async function proposeProfileEdit() {
  selectProvider('api')
  vi.mocked(requestModelPresetData).mockImplementationOnce(async ({ localToolHandler: call }) => {
    await call('list', { section: 'profile', offset: 0 })
    await call('propose_edit', { target: 'profile.desc', value: 'revised sample' })
    return { type: 'success', result: 'raw response' }
  })
  await sendTurn('raw-only request', '')
  return assistantState.turns.at(-1).proposals[0]
}

it('keeps a proposed replacement local and keeps each provider conversation apart', async () => {
  const proposal = await proposeProfileEdit()
  expect(proposal.status).toBe('pending')
  await updateProposals([proposal], 'apply')
  expect(proposal.status).toBe('applied')
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
  selectProvider('codex')
  await sendTurn('fresh', 'm')
  const request = lastRequest()
  expect(request).toContain('fresh')
  expect(request).not.toMatch(/raw-only|raw response|revised sample/)
  selectProvider('api')
  expect(assistantState.turns.at(-1).proposals[0]).toBe(proposal)
})

it('keeps conversations across reloads, with their proposals and the Codex mapping', async () => {
  await proposeProfileEdit()
  selectProvider('codex')
  await askAboutProfile()
  await reopen()
  await echoMaskedReply()
  selectProvider('api')
  const [proposal] = assistantState.turns[1].proposals
  expect(proposal).toMatchObject({ after: 'revised sample', status: 'pending' })
  await updateProposals([proposal], 'apply')
  expect(card.desc).toBe('revised sample')
  await reopen()
  await updateProposals(assistantState.turns[1].proposals, 'revert')
  expect(card.desc).toBe(description)
})

it('keeps what an unfinished answer had read and proposed when the page closes during it', async () => {
  selectProvider('api')
  let finish: () => void
  vi.mocked(requestModelPresetData).mockImplementationOnce(async ({ localToolHandler: call }) => {
    await call('propose_patch', { target: 'profile.desc', edits: [{ find: 'synthetic', replace: 'patched' }] })
    await new Promise<void>(resolve => (finish = resolve))
    return { type: 'success', result: 'finished' }
  })
  const done = sendTurn('go on', '')
  await expect.poll(() => [...saved.values()][0]?.turns[1].calls.length).toBe(1)
  // Another tab opens what is stored so far.
  vi.resetModules()
  const reloaded = await import('./assistantClient.svelte')
  await reloaded.openSessions()
  const reply = reloaded.assistantState.turns[1]
  expect(reply).toMatchObject({ error: language.assistant.interrupted, calls: [{ name: 'propose_patch' }] })
  await reloaded.updateProposals(reply.proposals, 'apply')
  expect(card.desc).toContain('patched words')
  finish()
  await done
})

it('asks for every room that has to be open when applying several changes', async () => {
  const newRoom = (roomId: string) => ({
    kind: 'add' as const,
    target: 'chat',
    before: '',
    after: '',
    status: 'pending' as const,
    at: { characterId: 'other', roomId, scope: 'room' as const },
    apply: vi.fn(async () => () => true),
  })
  const changes = ['a', 'b', 'c'].map(newRoom)
  const open = vi.fn(async ({ roomId }: { roomId?: string }) => roomId !== 'c')
  await updateProposals(changes, 'apply', open)
  expect(open.mock.calls.map(([at]) => at.roomId)).toEqual(['a', 'b', 'c'])
  expect(changes.map(change => change.status)).toEqual(['applied', 'applied', 'pending'])
})

it('works on another card and room without opening them, and saves them after applying', async () => {
  const room = { id: 'far', name: 'Far', message: [], note: 'before', localLore: [] }
  const other = {
    chaId: 'other',
    name: 'Other',
    desc: 'plain',
    alternateGreetings: [] as string[],
    chats: [{ ...room, _placeholder: true }] as object[],
  }
  Object.assign(db, { characters: [card, other] })
  openRoom({ message: [] })
  hydrate.mockImplementation(async (owner, index) => (owner.chats[index] = room))
  selectProvider('api')
  vi.mocked(requestModelPresetData).mockImplementationOnce(async ({ localToolHandler: call }) => {
    expect(String(await call('list', { section: 'characters', offset: 0 }))).toContain('Other')
    expect(await call('select_target', { character: 5, room: -1 })).toContain('error')
    expect(JSON.parse(String(await call('select_target', { character: 1, room: 0 })))).toEqual({
      character: 'Other',
      room: 'Far',
    })
    await call('list', { section: 'chat', offset: 0 })
    await call('propose_edit', { target: 'chat.note', value: 'after' })
    await call('propose_patch', { target: 'profile.desc', edits: [{ find: 'plain', replace: 'fancy' }] })
    expect(await call('read_dom', { selector: 'p', styles: [] })).toContain('error')
    return { type: 'success', result: 'pending' }
  })
  await sendTurn('change the other card', '')
  const [note, desc] = assistantState.turns.at(-1).proposals
  expect([note, desc].map(change => targetName(change.at))).toEqual(['Other · Far', 'Other'])
  await updateProposals([note, desc], 'apply')
  expect([room.note, other.desc, card.desc]).toEqual(['after', 'fancy', description])
  const { requestImmediateSave } = await import('../storage/databaseSave.svelte')
  await vi.waitFor(() => expect(requestImmediateSave).toHaveBeenCalledTimes(2))
  expect(requestImmediateSave).toHaveBeenCalledWith({
    characterIds: ['other'],
    chatTargets: [{ characterId: 'other', chatId: 'far' }],
  })
})

it('keeps past sessions per provider across reloads and resumes Codex ones with their own mask', async () => {
  await askAboutProfile()
  resetConversation()
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
  await sendTurn('later request', 'm')
  selectProvider('api')
  expect(assistantState.history.api).toEqual([])
  selectProvider('codex')
  await reopen()
  const titles = () => assistantState.history.codex.map(past => past.title)
  expect(titles()).toEqual(['masked request'])
  await resumeSession(assistantState.history.codex[0])
  expect(assistantState.turns[0].shown).toBe('masked request')
  expect(titles()).toEqual(['later request'])
  await echoMaskedReply()
  await deleteSession(assistantState.history.codex[0])
  resetConversation()
  await deleteSession(assistantState.history.codex[0])
  await drain()
  expect(saved.size).toBe(0)
})

it('views only images referenced by the original room, including generated swipes', async () => {
  selectProvider('api')
  db.assistantModelPresetId = 'other'
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  openRoom({
    message: [
      { role: 'char', kind: 'imageGeneration', data: '{{inlayed::a}}', swipes: ['{{inlayed::b}}'] },
      { role: 'user', data: '{{inlay::c}}' },
    ],
  })
  vi.mocked(requestModelPresetData).mockImplementationOnce(async arg => {
    expect(arg.tools.map(t => t.name)).toEqual(expect.arrayContaining(['view_asset', 'view_inlay']))
    const view = (index: number, id: string) => arg.localToolHandler('view_inlay', { index, id })
    expect(await view(0, 'c')).toContain('error')
    expect(getInlayAssetBlob).not.toHaveBeenCalled()
    const result = await view(0, 'b')
    if (typeof result === 'string') throw new Error(result)
    expect(JSON.parse(result.text)).toEqual({ index: 0, id: 'b', prompt: 'sunset', negativePrompt: 'rain', seed: 0 })
    expect(result.images).toMatchObject([{ kind: 'image', mime: 'image/jpeg' }])
    vi.mocked(getInlayMeta).mockResolvedValueOnce(null)
    expect(await view(1, 'c')).toMatchObject({ images: [{ mime: 'image/jpeg' }] })
    card.chats = []
    expect(await view(0, 'a')).toContain('error')
    return { type: 'success', result: 'reviewed' }
  })
  await sendTurn('review', '')
  expect(assistantState.turns.at(-1)).toMatchObject({ shown: 'reviewed', reads: ['history.0', 'history.1'] })
  expect(getInlayAssetBlob).not.toHaveBeenCalledWith('a')
})

it('returns only tag and tag bundle names to Codex without resolving masked text in the query', async () => {
  const tags = [{ name: 'night sky', description: '밤하늘' }, { name: 'starry sky' }]
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ tags }))
  vi.stubGlobal('fetch', fetch)
  call('list', { section: 'profile', offset: 0 })
  const query = '하늘 ⟦T1⟧'
  call('search_image_tags', { query })
  call('search_image_tags', { query: '###' })
  call('search_image_tags', { query: '### dus' })
  call('propose_image', { prompt: '### Dusk', negative_prompt: '', orientation: 'auto', style: '', references: [] })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
  await sendTurn('suggest tags', 'test')
  expect(fetch).toHaveBeenCalledWith(
    '/api/generation/images/tags?' + new URLSearchParams({ q: query }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  const { input } = JSON.parse(lastRequest())
  expect(JSON.parse(input.at(-4).output)).toEqual(['night sky', 'starry sky'])
  expect(input.slice(-3, -1).map(call => JSON.parse(call.output))).toEqual([['Dusk', 'Blur'], ['Dusk']])
  expect(assistantState.turns.at(-1)).toMatchObject({
    reads: ['profile', 'image tags', 'image tag bundles', 'image tag bundles'],
    images: [{ prompt: '### Dusk' }],
  })
})

it('expands API tag bundles for review and generates once into the open room with the selected style', async () => {
  selectProvider('api')
  // Two styles share a name; the selected one must be used. The other has no ID until the dialog lists it.
  for (const [id, secondkey, template] of [
    ['a', '', 'other style, {prompt}'],
    ['b', 'soft', 'soft style, {prompt}'],
  ]) {
    db.modules.push({
      id,
      lorebook: [
        {
          key: '',
          secondkey,
          comment: '프리셋 Soft',
          content: `[Binding]\nbound\n\n[Positive]\n${template}\n\n[Negative]\nblurry, ### Blur`,
        },
      ],
    })
  }
  db.imageStylePresetId = JSON.stringify(['b', 'soft'])
  vi.mocked(requestModelPresetData).mockImplementationOnce(async arg => {
    const search = async (query: string) =>
      JSON.parse(String(await arg.localToolHandler('search_image_tags', { query })))
    expect(await search('###')).toEqual(['Dusk', 'Blur'])
    expect(await search('### dus')).toEqual([{ name: 'Dusk', content: 'orange sky, sunset', source: 'Illustration' }])
    const propose = (style: string) =>
      arg.localToolHandler('propose_image', {
        prompt: 'sample scene, ### Dusk',
        negative_prompt: '### Blur',
        orientation: 'portrait',
        style,
      })
    expect(await propose('Missing')).toContain('error')
    await propose('')
    return { type: 'success', result: 'raw response' }
  })
  const messages: object[] = []
  openRoom({ message: messages })
  await sendTurn('draw something', '')
  // Another room of the card is open by the time the image is generated.
  currentChat = { id: 'later', message: [] }
  // Proposing only reads the presets.
  expect(db.modules[1]).toMatchObject({ lorebook: [{ secondkey: '' }] })
  const image = assistantState.turns.at(-1).images[0]
  expect(image).toMatchObject({
    prompt: 'sample scene, orange sky, sunset',
    negative: 'out of focus',
    orientation: 'portrait',
    style: { name: 'Soft' },
    status: 'pending',
  })
  expect(generateImageThroughWorkflow).not.toHaveBeenCalled()
  // The wait fails, yet the server still adds the image; retrying reuses that message.
  vi.mocked(generateImageThroughWorkflow).mockRejectedValueOnce(new Error('lost'))
  await generateImage(image)
  expect(generateImageThroughWorkflow).toHaveBeenCalledWith(
    expect.objectContaining({
      characterId: card.chaId,
      roomId: 'room',
      prompt: 'soft style, sample scene, orange sky, sunset',
      negativePrompt: 'blurry, out of focus,\nout of focus',
      appendAs: image.messageId,
    }),
  )
  expect(db).toMatchObject({ imageStylePresetId: JSON.stringify(['b', 'soft']), imageGenerationPresetId: 1 })
  expect(image.status).toBe('failed')
  messages.push({ role: 'char', kind: 'imageGeneration', chatId: image.messageId, data: '{{inlayed::kept}}' })
  await generateImage(image)
  expect(generateImageThroughWorkflow).toHaveBeenCalledTimes(1)
  expect(image).toMatchObject({ status: 'done', reference: '{{inlayed::kept}}' })
})

it('uses the requested reference presets for one image without changing the enabled ones', async () => {
  selectProvider('api')
  vi.mocked(requestModelPresetData).mockImplementationOnce(async arg => {
    const propose = (references: string[]) =>
      arg.localToolHandler('propose_image', {
        prompt: '>>C5|1girl<<',
        negative_prompt: '',
        orientation: 'auto',
        style: '',
        references,
      })
    expect(await propose(['Missing'])).toContain('error')
    expect(await propose(['Pose', 'Mood'])).toContain('error')
    await propose(['Pose'])
    await propose([])
    return { type: 'success', result: 'proposed' }
  })
  openRoom({ message: [] })
  await sendTurn('draw something', '')
  const [chosen, unspecified] = assistantState.turns.at(-1).images
  expect(chosen.references).toEqual([{ id: 'pose', name: 'Pose' }])
  // The current preset cannot send references, so nothing is generated without them.
  await generateImage(chosen)
  expect(chosen).toMatchObject({ status: 'failed', error: language.assistant.referenceUnavailable('Pose') })
  expect(generateImageThroughWorkflow).not.toHaveBeenCalled()
  db.imageGenerationPresetId = 1
  await generateImage(chosen)
  await generateImage(unspecified)
  expect(vi.mocked(generateImageThroughWorkflow).mock.calls).toMatchObject([
    [{ prompt: '>>C5|1girl<<', referencePresetIds: ['pose'] }],
    [{ referencePresetIds: undefined }],
  ])
  expect(db.imageReferencePresetIds).toEqual(['enabled'])
})

const ask = async (text: string) => {
  chat.mockResolvedValueOnce(stream({ type: 'delta', text }))
  await sendTurn(text, 'model')
}
// Requests are queued, so this one is answered after every save made before it.
const drain = () => listSessions()
// Loads what is stored, as after a reload: a newer revision replaces every copy in memory.
const reopen = async () => {
  await openSessions()
  for (const session of saved.values()) session.revision++
  await openSessions()
}
const stored = () => [...saved.values()].map(({ title, open, revision }) => ({ title, open, revision }))

it('saves each session on its own, only when it changed, and reopens the latest provider', async () => {
  await ask('first')
  selectProvider('api')
  assistantState.turns.push({ role: 'user', sent: 'private', shown: 'private' })
  await openSessions()
  vi.resetModules()
  const reloaded = await import('./assistantClient.svelte')
  await reloaded.openSessions()
  expect(reloaded.assistantState.provider).toBe('api')
  expect(reloaded.assistantState.turns).toMatchObject([{ shown: 'private' }])
  selectProvider('codex')
  expect(assistantState.turns).toMatchObject([{ shown: 'first' }, { shown: 'first' }])
  resetConversation()
  await ask('second')
  await openSessions()
  // Looking at sessions saves nothing: the first was saved when asked, answered and closed.
  expect(stored()).toMatchObject([
    { title: 'first', open: false, revision: 3 },
    { open: true, revision: 1 },
    { title: 'second', open: true, revision: 2 },
  ])
  expect(assistantState.history).toMatchObject({ codex: [{ title: 'first' }], api: [] })
})

it('keeps a session whose saves failed and stores it when the window is opened again', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const online = forageStorage.authFetch
  const request = vi
    .spyOn(forageStorage, 'authFetch')
    .mockImplementation((url, init) =>
      init?.method === 'PUT' ? Promise.reject(new Error('offline')) : online(url, init),
    )
  await ask('first')
  await vi.waitFor(() => expect(assistantState.error).toBe(language.assistant.saveFailed))
  resetConversation()
  await openSessions()
  expect(saved.size).toBe(0)
  expect(assistantState.history.codex).toMatchObject([{ title: 'first' }])
  request.mockRestore()
  await openSessions()
  expect(stored()).toMatchObject([{ title: 'first', open: false }])
  expect(assistantState.history.codex).toMatchObject([{ title: 'first' }])
  log.mockRestore()
})

// Another tab saves its own version of the only session.
const saveElsewhere = () => {
  const [session] = saved.values()
  const turns = [{ role: 'user' as const, sent: 'newer', shown: 'newer' }]
  saved.set(session.id, { ...session, title: 'newer', turns, revision: 5, savedAt: ++clock.now })
}

it('keeps both versions when another tab changed the session', async () => {
  await ask('first')
  await drain()
  saveElsewhere()
  await ask('second')
  await vi.waitFor(() => expect(assistantState.error).toBe(language.assistant.saveConflict))
  resetConversation()
  await drain()
  expect(stored()).toMatchObject([{ title: 'newer' }, { title: 'first', open: false }])
  // The list follows the new ID, so reopening and deleting act on this copy.
  await resumeSession(assistantState.history.codex[0])
  expect(assistantState.turns).toHaveLength(4)
  resetConversation()
  await deleteSession(assistantState.history.codex[0])
  expect(stored()).toMatchObject([{ title: 'newer' }])
})

it('deletes its own copy, not the other version, when a conflict is found while deleting', async () => {
  await ask('first')
  await drain()
  saveElsewhere()
  assistantState.turns.push({ role: 'user', sent: 'more', shown: 'more' })
  resetConversation()
  await deleteSession(assistantState.history.codex[0])
  expect(stored()).toMatchObject([{ title: 'newer' }])
  expect(assistantState.history.codex).toEqual([])
})

it('keeps a conflicting copy reachable when saving it as a new session fails at first', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  await ask('first')
  await drain()
  saveElsewhere()
  const online = forageStorage.authFetch
  let puts = 0
  const request = vi.spyOn(forageStorage, 'authFetch').mockImplementation((url, init) => {
    return init?.method === 'PUT' && ++puts === 2 ? Promise.reject(new Error('offline')) : online(url, init)
  })
  assistantState.turns.push({ role: 'user', sent: 'more', shown: 'more' })
  resetConversation()
  await drain()
  expect(stored()).toMatchObject([{ title: 'newer' }])
  request.mockRestore()
  await resumeSession(assistantState.history.codex[0])
  expect(assistantState.turns).toHaveLength(3)
  await drain()
  expect(stored()).toMatchObject([{ title: 'newer' }, { title: 'first' }])
  resetConversation()
  await deleteSession(assistantState.history.codex[0])
  expect(stored()).toMatchObject([{ title: 'newer' }])
  log.mockRestore()
})

async function startSlowChange() {
  await ask('first')
  let finish: () => void
  const apply = () => new Promise<() => true>(resolve => (finish = () => resolve(() => true)))
  const at = { characterId: 'card' }
  const change = { kind: 'edit' as const, target: 'x', before: '', after: '', status: 'pending' as const, at, apply }
  assistantState.turns[1].proposals.push(change)
  const done = updateProposals(assistantState.turns[1].proposals, 'apply')
  return async () => {
    finish()
    await done
    await drain()
  }
}

it('continues the same copy when the window is opened while a change was still running', async () => {
  const finish = await startSlowChange()
  await openSessions()
  await ask('second')
  await finish()
  const [session] = saved.values()
  expect(session.turns.map(turn => turn.shown)).toEqual(['first', 'first', 'second', 'second'])
  expect(session.turns[1].proposals).toMatchObject([{ status: 'applied' }])
  expect(assistantState.turns[1].proposals).toMatchObject([{ status: 'applied' }])
})

it('does not let a change that was still running replace what another tab saved meanwhile', async () => {
  const finish = await startSlowChange()
  await openSessions()
  saveElsewhere()
  await openSessions()
  await finish()
  expect(assistantState.turns).toMatchObject([{ shown: 'newer' }])
  expect(stored()).toMatchObject([{ title: 'newer', revision: 5 }])
})

it('opens only the latest of the sessions that earlier versions kept open per character', async () => {
  const legacy = (id: string, savedAt: number) =>
    saved.set(id, {
      id,
      characterId: id,
      provider: 'codex',
      open: true,
      title: id,
      revision: 1,
      savedAt,
      turns: [{ role: 'user', sent: id, shown: id }],
      mask: null,
    })
  legacy('older', ++clock.now)
  legacy('newer', ++clock.now)
  resetConversation()
  saved.get('newer').open = false
  vi.resetModules()
  const closed = await import('./assistantClient.svelte')
  await closed.openSessions()
  // The latest was closed for a new conversation, which an older one must not replace.
  expect(closed.assistantState.turns).toEqual([])
  expect(closed.assistantState.history.codex.map(past => past.title)).toEqual(['newer', 'older'])
  saved.get('newer').open = true
  vi.resetModules()
  const client = await import('./assistantClient.svelte')
  await client.openSessions()
  expect(client.assistantState.turns).toMatchObject([{ shown: 'newer', characterId: 'newer' }])
  expect(client.assistantState.history.codex.map(past => past.title)).toEqual(['older'])
})

it('tells the model where the open card changed, including right after a summary', async () => {
  await ask('first')
  await ask('second')
  card = { ...card, chaId: 'other card' }
  await ask('third')
  const contents = () => JSON.parse(lastRequest()).input.map((message: { content: string }) => message.content)
  expect(contents()).toEqual(['first', 'first', 'second', 'second', expect.stringMatching(/different.*card.*\nthird$/)])
  await ask('fourth')
  expect(contents().at(-1)).toBe('fourth')
  assistantState.turns.splice(4, 0, { role: 'assistant', summary: true, sent: 'summary', shown: 'summary' })
  await ask('fifth')
  expect(contents()[0]).toMatch(/different.*card.*\nthird$/)
})

it('lists a session that fails to load instead of hiding the others', async () => {
  await ask('first')
  await drain()
  saveElsewhere()
  const online = forageStorage.authFetch
  const request = vi
    .spyOn(forageStorage, 'authFetch')
    .mockImplementation((url, init) =>
      String(url).endsWith('/sessions') ? online(url, init) : Promise.reject(new Error('damaged')),
    )
  await openSessions()
  expect(assistantState.turns).toEqual([])
  expect(assistantState.history.codex).toMatchObject([{ title: 'newer' }])
  request.mockRestore()
  await openSessions()
  expect(assistantState.turns).toMatchObject([{ shown: 'newer' }])
  // Closed on the other device, so it is not brought back here.
  saveElsewhere()
  saved.values().next().value.open = false
  saved.values().next().value.revision = 9
  await openSessions()
  expect(assistantState.turns).toEqual([])
  expect(assistantState.history.codex).toMatchObject([{ title: 'newer' }])
})

it('keeps an unsaved copy while saving it still fails, even when another device has a newer version', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  await ask('first')
  await drain()
  saveElsewhere()
  assistantState.turns.push({ role: 'user', sent: 'only here', shown: 'only here' })
  const online = forageStorage.authFetch
  const request = vi
    .spyOn(forageStorage, 'authFetch')
    .mockImplementation((url, init) =>
      init?.method === 'PUT' ? Promise.reject(new Error('offline')) : online(url, init),
    )
  await openSessions()
  expect(assistantState.turns.at(-1).shown).toBe('only here')
  request.mockRestore()
  await openSessions()
  expect(stored()).toMatchObject([{ title: 'newer' }, { title: 'first' }])
  log.mockRestore()
})

it('applies and undoes a batch in order with one save each', async () => {
  const log: string[] = []
  const proposals = ['a', 'b'].map(target => ({
    kind: 'edit' as const,
    target,
    before: '',
    after: '',
    status: 'pending' as const,
    at: { characterId: 'card' },
    apply: async () => {
      log.push('+' + target)
      return () => !!log.push('-' + target)
    },
  }))
  assistantState.turns.push({ role: 'assistant', sent: 'x', shown: 'x', proposals })
  const turn = assistantState.turns.at(-1)
  const save = vi.spyOn(forageStorage, 'authFetch')
  await updateProposals(turn.proposals, 'apply')
  await updateProposals(turn.proposals, 'revert')
  await drain()
  expect(log).toEqual(['+a', '+b', '-b', '-a'])
  // One for each batch, then the list.
  expect(save.mock.calls.map(([, init]) => init?.method)).toEqual(['PUT', 'PUT', undefined])
  save.mockRestore()
})

it('folds the older part of a long conversation into a summary and sends the rest', async () => {
  selectProvider('api')
  for (let n = 0; n < 40; n++) {
    assistantState.turns.push(
      { role: 'user', sent: 'q' + n, shown: 'q' + n },
      { role: 'assistant', sent: 'a', shown: 'a' },
    )
  }
  // Undone after the summary was written, which only the current state can report.
  const undone = {
    kind: 'edit',
    target: 'profile.desc',
    before: '',
    after: '',
    status: 'reverted',
    apply: () => null,
  } as const
  assistantState.turns[1].proposals = [undone]
  vi.mocked(requestModelPresetData)
    .mockImplementationOnce(async (arg, preset) => {
      expect(preset).toBe(db.modelPresets[1])
      expect(arg.formated[1].content).toBe('q0')
      return { type: 'success', result: 'short summary' }
    })
    .mockImplementationOnce(async arg => {
      expect(arg.formated[0].content).toContain('short summary')
      expect(arg.formated[0].content).toMatch(/profile\.desc.*reverted/)
      const history = arg.formated.slice(1)
      expect(history[0].role).toBe('user')
      expect(history.length).toBeLessThan(20)
      expect(history.at(-1).content).toBe('latest')
      return { type: 'success', result: 'ok' }
    })
  await sendTurn('latest', '')
  expect(assistantState.turns.filter(turn => turn.summary).map(turn => turn.shown)).toEqual(['short summary'])
  expect(assistantState.turns.at(-1)).toMatchObject({ shown: 'ok' })
})

it('keeps preview placeholders intact and withholds unexpected local errors from Codex', async () => {
  call('list', { section: 'profile', offset: 0 })
  const sample = { text: '⟦T1⟧', find: '', replace: '', flags: '' }
  call('preview_text', sample)
  call('preview_text', sample)
  preview
    .mockImplementationOnce((_, args) => args.text)
    .mockImplementationOnce(() => {
      throw new Error('Unexpected failure with synthetic words')
    })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
  await sendTurn('check it', 'm')
  expect(preview).toHaveBeenCalledWith(null, sample)
  const payload = lastRequest()
  expect(payload).not.toContain('synthetic')
  const { input } = JSON.parse(payload)
  expect(input.at(-2).output).toBe(sample.text)
  expect(JSON.parse(input.at(-1).output).error).toBeTruthy()
})

it('puts attached files in the question and sends images with that turn only', async () => {
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
  await sendTurn('look', 'm', [
    { name: 'notes.txt', text: 'sample notes' },
    { name: 'shot.png', image: 'data:image/png;base64,AAAA', thumb: 'data:image/png;base64,AA' },
  ])
  const first = JSON.parse(lastRequest()).input.at(-1)
  expect(first.content).toBe('look\n\n<file name="notes.txt">\nsample notes\n</file>')
  expect(first.images).toEqual(['data:image/png;base64,AAAA'])
  expect(assistantState.turns.at(-2)).toMatchObject({
    shown: 'look',
    attachments: [{ name: 'notes.txt' }, { name: 'shot.png' }],
  })
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'second' }))
  await regenerate('m', 0)
  expect(JSON.parse(lastRequest()).input).toEqual([first])
  expect(assistantState.turns.map(turn => turn.shown)).toEqual(['look', 'second'])
  await expect.poll(() => JSON.stringify([...saved.values()])).toContain('sample notes')
  expect(JSON.stringify([...saved.values()])).not.toContain('AAAA')
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'ok' }))
  await sendTurn('again', 'm')
  expect(lastRequest()).toContain('sample notes')
  expect(lastRequest()).not.toContain('AAAA')
  // A preset without vision refuses images instead of silently dropping them.
  selectProvider('api')
  await sendTurn('look', '', [{ name: 'shot.png', image: 'data:image/png;base64,AAAA' }])
  expect(assistantState.turns.at(-1).error).toMatch(/cannot take images/)
})

it('regenerates in place but keeps a conversation whose changes can still be undone', async () => {
  await proposeProfileEdit()
  const { id } = assistantState.session
  const reply = (result: string) => vi.mocked(requestModelPresetData).mockResolvedValueOnce({ type: 'success', result })
  reply('retried')
  await regenerate('', 0)
  expect(assistantState.session.id).toBe(id)
  expect(assistantState.turns.map(turn => turn.shown).slice(1)).toEqual(['retried'])

  resetConversation()
  await proposeProfileEdit()
  const original = assistantState.session.id
  await updateProposals(assistantState.turns[1].proposals, 'apply')
  reply('retried')
  await regenerate('', 0)
  expect(assistantState.turns.map(turn => turn.shown).slice(1)).toEqual(['retried'])
  await resumeSession(assistantState.history.api.find(past => past.id === original))
  await updateProposals(assistantState.turns[1].proposals, 'revert')
  expect(card.desc).toBe(description)
})

it('branches with the mask its placeholders need and leaves the original as it was', async () => {
  await askAboutProfile()
  chat.mockResolvedValueOnce(stream({ type: 'delta', text: 'later answer' }))
  await sendTurn('later request', 'm')
  branchSession(2)
  expect(assistantState.turns).toHaveLength(2)
  // Reloaded from storage, so the branch has to carry its own mapping.
  await reopen()
  expect(assistantState.turns).toHaveLength(2)
  await echoMaskedReply()
  await resumeSession(assistantState.history.codex[0])
  expect(assistantState.turns.at(-1).shown).toBe('later answer')
})

it('applies and undoes a proposal on its own card while another is open, and saves that card', async () => {
  const proposal = await proposeProfileEdit()
  const original = card
  const other = { ...card, chaId: 'other card' }
  Object.assign(db, { characters: [original, other] })
  card = other
  const { requestImmediateSave } = await import('../storage/databaseSave.svelte')
  await updateProposals([proposal], 'apply')
  expect([original.desc, other.desc]).toEqual(['revised sample', description])
  await vi.waitFor(() => expect(requestImmediateSave).toHaveBeenCalledWith({ characterIds: [original.chaId] }))
  await updateProposals([proposal], 'revert')
  expect(original.desc).toBe(description)
  await vi.waitFor(() => expect(requestImmediateSave).toHaveBeenCalledTimes(2))
  Object.assign(db, { characters: [other] })
  await updateProposals([proposal], 'apply')
  expect(proposal.status).toBe('stale')
})
