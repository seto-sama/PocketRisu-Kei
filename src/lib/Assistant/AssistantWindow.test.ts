// @vitest-environment happy-dom
import { tick } from 'svelte'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { language } from 'src/lang'
import { alertState } from 'src/ts/alert.svelte'
import type { ModelPreset } from 'src/ts/preset/types'
import { cleanupMounted, createTarget, mountTest } from 'src/lib/__testMount'
import {
  assistantState,
  MAX_QUESTION_CHARS,
  openSessions,
  resetConversation,
  type Turn,
} from 'src/ts/assistant/assistantClient.svelte'
import * as codex from 'src/ts/assistant/codexStream'
import { createInspector } from 'src/ts/assistant/inspect'
import type { Proposal } from 'src/ts/assistant/types'
import { mdViewport } from 'src/ts/gui/breakpoints'
import { requestDialogCloseAction } from 'src/ts/gui/escapeKey'
import { getCurrentCharacter } from 'src/ts/storage/database.svelte'
import { DBState, overlayState, selectCharacter, messageScroll, settingsMenu, uiState } from 'src/ts/stores.svelte'
import { SettingsRoute } from 'src/ts/routing'
import { messageAction } from 'src/ts/assistant/messageActions'
import { createBlankChar } from 'src/ts/blankCharacter'
import { createHypaV3Preset } from 'src/ts/process/memory/hypav3Preset'
import * as memory from 'src/ts/process/memory/hypav3Summarize'
import { installFilePickerContextMenu, serverDriveFileRequest } from 'src/ts/serverDriveFilePicker.svelte'
import HypaV3Modal from '../Others/HypaV3Modal.svelte'
import AssistantDialog from './AssistantDialog.svelte'

const { saved } = vi.hoisted(() => ({ saved: new Map<string, object>() }))
vi.mock('src/ts/storage/client', () => ({
  forageStorage: {
    authFetch: async (url: string, init: RequestInit = {}) => {
      if (url.endsWith('/sessions')) return Response.json([...saved.values()])
      const { pathname, searchParams } = new URL(url, 'http://x')
      if (pathname.includes('/sessions/')) {
        const id = pathname.split('/').at(-1)
        if (init.method === 'DELETE') saved.delete(id)
        if (init.method !== 'PUT') return Response.json(saved.get(id) ?? {})
        const revision = Number(searchParams.get('revision')) + 1
        saved.set(id, { ...JSON.parse(String(init.body)), id, revision, savedAt: 0 })
        return Response.json({ revision })
      }
      return Response.json(
        url.endsWith('/models')
          ? [{ id: 'sample-model', name: 'Sample model' }]
          : { connected: url.endsWith('/status'), planUsage: true },
      )
    },
  },
}))

vi.mock('src/ts/assistant/assetImage', () => ({ encodeImage: vi.fn(), dataUrl: () => 'data:sample' }))

beforeEach(async () => {
  assistantState.error = ''
  DBState.db = { characters: [createBlankChar()] } as typeof DBState.db
  selectCharacter(0)
  // Once every session is stored, an empty store drops them all.
  await openSessions()
  saved.clear()
  await openSessions()
  assistantState.status = null
  assistantState.models = []
})

afterEach(async () => {
  await cleanupMounted()
  overlayState.assistantOpen = false
  selectCharacter(-1)
  vi.restoreAllMocks()
})

async function openMessageActions() {
  const db = DBState.db
  const card = db.characters[0]
  const chat = card.chats[0]
  chat.message = ['skip', 'one', 'two'].map((data, i) => ({ role: 'char', chatId: 'm' + i, data }))
  return { db, card, chat, target: await openDialog() }
}

it('opens the selected range in manual summary and only sends it to memory on user confirmation', async () => {
  const { db, card, chat, target } = await openMessageActions()
  db.hypaV3 = true
  db.hypaV3Presets = [createHypaV3Preset()]
  db.hypaV3PresetId = 0
  const run = vi.spyOn(memory, 'summarize').mockResolvedValue('local result')
  mountTest(HypaV3Modal, { target: createTarget() })
  const actions = [
    messageAction({ db, card, chat }, { action: 'summarize', start: 1, end: 2 }),
    messageAction({ db, card, chat }, { action: 'jump', start: 1, end: 1 }),
  ]
  assistantState.session.turns = [{ role: 'assistant', shown: '', sent: '', actions }]
  await tick()
  button(language.hypaV3Modal.manualSummarize + ' · #1–#2').click()
  const selected = () =>
    [...document.querySelectorAll('[role="checkbox"][aria-checked="true"]')].map(el => el.getAttribute('aria-label'))
  await expect.poll(selected).toEqual(['#1', '#2'])
  expect(run).not.toHaveBeenCalled()
  button(language.hypaV3Modal.manualSummarizeGenerate).click()
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  expect(run.mock.calls[0][0].map(message => message.content)).toEqual(['one', 'two'])
  expect(chat.hypaV3Data.summaries).toEqual([])
  expect(target.textContent).not.toContain('local result')
  button(language.apply).click()
  expect(chat.hypaV3Data.summaries).toMatchObject([{ text: 'local result', chatMemos: ['m1', 'm2'] }])
  overlayState.hypaV3ModalOpen = false
  await tick()
  button(language.goToChat + ' · #1').click()
  expect(messageScroll.target).toMatchObject({ index: 1, messageId: 'm1' })
})

it('opens the translator with the range without changing the regular translation draft', async () => {
  const ctx = await openMessageActions()
  ctx.db.translator = 'en'
  ctx.db.translationDialogClearAfterConfirm = false
  ctx.db.translatorPresets = []
  ctx.db.translationDialogPromptPresetId = ''
  ctx.db.translationDialogModelPresetId = ''
  const actions = [messageAction(ctx, { action: 'translate', start: 1, end: 2 })]
  const key = 'risu-translation-dialog-cache'
  const draft = JSON.stringify({ input: 'existing' })
  localStorage.setItem(key, draft)
  assistantState.session.turns = [{ role: 'assistant', shown: '', sent: '', actions }]
  await tick()
  button(language.translate + ' · #1–#2').click()
  await expect.poll(() => [...document.querySelectorAll('textarea')].map(el => el.value)).toContain('one\n\ntwo')
  button(language.cancel).click()
  await tick()
  expect(localStorage.getItem(key)).toBe(draft)
  localStorage.removeItem(key)
})

function button(label: string) {
  return [...document.querySelectorAll('button')].find(
    el => el.getAttribute('aria-label') === label || el.title === label || el.textContent.trim() === label,
  )!
}

async function choose(label: string) {
  button(language.menu).click()
  await tick()
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    el => el.textContent.trim() === label,
  )
  item.click()
  await tick()
}

async function openDialog(turn: Turn = { role: 'user', shown: 'sample', sent: 'sample' }, desktop = true) {
  vi.spyOn(mdViewport, 'current', 'get').mockReturnValue(desktop)
  DBState.db.modelPresets = [
    { id: 'sample', name: 'Sample preset' },
    { id: 'other', name: 'Other preset' },
  ] as ModelPreset[]
  DBState.db.assistantModelPresetId = 'sample'
  assistantState.provider = 'api'
  assistantState.session.turns = [{ characterId: DBState.db.characters[0].chaId, ...turn }]
  overlayState.assistantOpen = true
  const target = createTarget()
  mountTest(AssistantDialog, { target })
  await tick()
  await expect.poll(() => assistantState.loading).toBe(false)
  return target
}

it('shows help on hover and collapses on click but not after dragging', async () => {
  const target = await openDialog()
  const handle = button(language.assistant.collapse)
  handle.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
  await expect.poll(() => document.body.textContent).toContain(language.assistant.move)
  handle.setPointerCapture = vi.fn()
  handle.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    }),
  )
  handle.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 70, clientY: 90 }))
  handle.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 }))
  handle.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
  await tick()
  expect(handle.getAttribute('aria-expanded')).toBe('true')

  const input = target.querySelector('textarea')!
  handle.click()
  await tick()
  expect(input.closest('[hidden]')).toBeTruthy()
  button(language.assistant.expand).click()
  await tick()
  expect(input.closest('[hidden]')).toBeNull()
  handle.click()
  await tick()
  overlayState.assistantOpen = false
  await tick()
  expect(target.querySelector('aside')).toBeNull()
  overlayState.assistantOpen = true
  await tick()
  expect(button(language.assistant.collapse).getAttribute('aria-expanded')).toBe('true')
})

it('uses a full screen without a collapse control on mobile and goes back through settings first', async () => {
  const target = await openDialog(undefined, false)
  const panel = target.querySelector<HTMLElement>('[role="dialog"]')!
  expect(panel.getAttribute('aria-modal')).toBe('true')
  expect(button(language.assistant.collapse)).toBeUndefined()
  await choose(language.settings)
  expect(requestDialogCloseAction()).toBe(true)
  await tick()
  expect(button(language.menu)).toBeTruthy()
  expect(requestDialogCloseAction()).toBe(true)
  await tick()
  expect(target.querySelector('aside')).toBeNull()
})

it('requires a model preset for API requests and shows the selected name', async () => {
  const target = await openDialog()
  DBState.db.assistantModelPresetId = undefined
  await tick()
  expect(target.querySelector('textarea')).toBeNull()
  button(language.assistant.settings).click()
  await tick()
  button(language.modelPresetUnset).click()
  await tick()
  const other = [...document.querySelectorAll<HTMLElement>('.preset-picker-item')].find(item =>
    item.textContent.includes('Other preset'),
  )
  other.click()
  await tick()
  expect(DBState.db.assistantModelPresetId).toBe('other')
  button(language.assistant.backToChat).click()
  await tick()
  expect(target.textContent).toContain('Other preset')
  expect(target.querySelector('textarea')).toBeTruthy()
})

it('allows a custom ChatGPT model ID in place of a listed model', async () => {
  const target = await openDialog()
  await choose(language.settings)
  button('ChatGPT').click()
  await expect.poll(() => target.textContent).toContain('Sample model')
  button(language.assistant.modelId).click()
  await tick()
  const model = target.querySelector<HTMLInputElement>(`input[aria-label="${language.assistant.modelId}"]`)!
  model.value = 'custom'
  model.dispatchEvent(new Event('input', { bubbles: true }))
  expect(DBState.db.assistantModel).toBe('custom')
})

async function openWithDraft() {
  const target = await openDialog()
  const input = target.querySelector('textarea')!
  input.value = 'draft'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return target
}

async function openMentions() {
  const stream = vi.spyOn(codex, 'streamCodex').mockResolvedValue([])
  const target = await openDialog()
  assistantState.provider = 'codex'
  await expect.poll(() => target.querySelector('textarea')).toBeTruthy()
  const input = target.querySelector('textarea')!
  const type = async (text: string) => {
    input.value = text
    input.setSelectionRange(text.length, text.length)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await tick()
  }
  const press = (key: string, options: KeyboardEventInit = {}) =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key, ...options, bubbles: true, cancelable: true }))

  const options = () => target.querySelectorAll<HTMLButtonElement>('[role="option"]')
  const send = async () => {
    button(language.assistant.send).click()
    await expect.poll(() => assistantState.streaming).toBe(false)
    return stream.mock.calls.at(-1)[0].input
  }
  return { target, input, type, press, options, send, stream }
}

it('finds scripts beyond the first page without offering assets as mentions', async () => {
  const db = DBState.db
  const card = db.characters[0]
  db.togglePresets = Array.from({ length: 60 }, (_, i) => ({ name: 'Sky' + i, values: {} }))
  card.name = 'Bloom'
  card.image = 'assets/icon.png'
  card.additionalAssets = [['Aurora', 'assets/light.png', 'png']]
  card.customscript = [{ comment: ' Aurora ', in: 'dawn', out: 'day', type: 'editdisplay' }]
  db.enabledModules = ['m']
  db.modules = [{ id: 'm', regex: card.customscript, assets: [['Bloom', 'assets/b.png', 'png']] }] as typeof db.modules
  const { options, type, send } = await openMentions()
  await type('@')
  expect(options().length).toBeLessThan(db.togglePresets.length)
  await type('@Bloom')
  expect(options()).toHaveLength(0)
  await type('@Aurora')
  expect(options()).toHaveLength(2)
  await type('@Sample preset @Aurora에서')
  expect(await send()).toEqual([{ role: 'user', content: '@[presets.model.0] @[cbs.card.0|cbs.module.0]에서' }])
})

it('mentions lore entries and individual activation keys across sources', async () => {
  const db = DBState.db
  const card = db.characters[0]
  const entry = {
    comment: 'Estuary',
    key: 'Reed, Tide',
    secondkey: 'Mist, Salt',
    selective: true,
    mode: 'normal' as const,
    alwaysActive: false,
    insertorder: 100,
    content: 'private text',
  }
  card.globalLore = [{ ...entry, mode: 'folder', comment: 'Map', key: 'folder-id' }, entry]
  card.chats[0].localLore = [{ ...entry, comment: 'Pier', key: 'Tide', selective: false }]
  db.enabledModules = ['m']
  db.modules = [
    { id: 'm', lorebook: [{ ...entry, comment: 'Harbor', key: 'Tide', alwaysActive: true }] },
  ] as typeof db.modules
  const { options, type, input, send } = await openMentions()
  await type('@Salt')
  const keys = options()
  expect(keys).toHaveLength(1)
  expect(keys[0].textContent).toContain('Estuary')
  keys[0].click()
  await tick()
  await type(input.value + '@Estuary @Tide @Harbor')
  expect(await send()).toEqual([
    {
      role: 'user',
      content:
        '@[lorebook.card.1.secondkey.1] @[lorebook.card.1] @[lorebook.card.1.key.1|lorebook.local.0.key.0] @[lorebook.module.0]',
    },
  ])
})

it('expires a variable mention when the same key belongs to another room', async () => {
  const card = DBState.db.characters[0]
  card.chats[0].scriptstate = { $phase: 'local value' }
  const { target, type, press, send } = await openMentions()
  await type('@$pha')
  expect(target.querySelector('[role="listbox"]').textContent).not.toContain('local value')
  press('Tab')
  await tick()
  expect(await send()).toEqual([{ role: 'user', content: '@[chat.var.0] ' }])
  card.chats[0] = { ...card.chats[0], id: 'other' }
  await type('follow up')
  expect((await send())[0]).toEqual({ role: 'user', content: '[expired mention] ' })
})

it('picks exact mentions and refuses incomplete or stale selections', async () => {
  const db = DBState.db
  db.customPromptTemplateToggle = 'group=Group=group\nfirst=Night light\nsecond=Night light'
  db.togglePresets = [{ name: 'Soft light', values: {} }]
  db.personas = Array.from({ length: 3 }, (_, i) => ({
    name: 'Lilac',
    id: 'p' + i,
    note: 'Local note ' + i,
    icon: '',
    personaPrompt: '',
  }))
  db.selectedPersona = 0
  db.username = 'Lilac'
  const { target, input, type, press, options, send, stream } = await openMentions()
  await type('Check @Night')
  expect(options()).toHaveLength(2)
  press('Enter', { isComposing: true })
  press('Tab', { shiftKey: true })
  expect(input.value).toBe('Check @Night')
  press('ArrowDown')
  press('ArrowDown')
  press('Enter')
  await tick()
  expect(input.value).toContain('Night light')
  await type(input.value + 'and @Lil')
  expect(target.textContent).toContain('Local note 2')
  options()[2].click()
  await tick()
  await type(input.value + 'with @soft light')
  await send()
  expect(assistantState.turns[0]).toMatchObject({
    shown: expect.stringContaining('Night light'),
    sent: 'Check @[toggles.2] and @[persona.2] with @[presets.toggle.0]',
  })
  await type('@Night')
  button(language.assistant.send).click()
  expect(stream).toHaveBeenCalledTimes(1)
  expect(assistantState.error).toBe(language.assistant.staleMention)
  options()[0].click()
  await tick()
  db.customPromptTemplateToggle = 'group=Group=group\nother=Night light'
  button(language.assistant.send).click()
  expect(stream).toHaveBeenCalledTimes(1)
  expect(assistantState.error).toBe(language.assistant.staleMention)
  expect(input.value).toContain('Night light')
})

it('branches after confirmation and refills the next question with its mentions', async () => {
  DBState.db.customPromptTemplateToggle = 'first=Night light\nsecond=Night light'
  const { target, input, type, options, send } = await openMentions()
  assistantState.session.turns = []
  await type('first question')
  await send()
  await type('@Night')
  options()[1].click()
  await tick()
  await send()
  // As loaded from storage: file text is part of the question and the original image is gone.
  assistantState.turns[2].attachments = [
    { name: 'note.txt' },
    { name: 'shot.png', thumb: 'data:sample' },
    { name: 'more.txt' },
  ]
  assistantState.turns[2].sent += '\n\n<file name="note.txt">\nkept\n</file>\n\n<file name="more.txt">\nalso\n</file>'
  await type('unsent')
  button(language.reroll).click()
  expect(assistantState.error).toBe(language.assistant.attachmentExpired)
  expect(assistantState.streaming).toBe(false)
  assistantState.error = ''
  button(language.branch).click()
  alertState.confirmations.at(-1).complete(false)
  await tick()
  expect(assistantState.turns).toHaveLength(4)
  expect(input.value).toBe('unsent')
  button(language.branch).click()
  alertState.confirmations.at(-1).complete(true)
  await expect.poll(() => input.value).toContain('Night light')
  expect(assistantState.turns).toHaveLength(2)
  expect(target.textContent).toContain(language.assistant.attachmentExpired)
  await type(input.value + 'again')
  expect((await send()).at(-1)).toEqual({
    role: 'user',
    content: '@[toggles.1] again\n\n<file name="note.txt">\nkept\n</file>\n\n<file name="more.txt">\nalso\n</file>',
  })
})

it('attaches files from Server Drive on right-click', async () => {
  onTestFinished(installFilePickerContextMenu())
  const target = await openDialog()
  const pick = (...files: [content: string, name: string][]) => {
    button(language.assistant.attach).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    const type = 'application/octet-stream'
    serverDriveFileRequest.current.finish(files.map(([content, name]) => new File([content], name, { type })))
  }
  pick(['sample', 'note.txt'], ['\0', 'picture.png'])
  await expect.poll(() => target.querySelector('img')?.src).toBe('data:sample')
  expect(target.textContent).toContain('note.txt')
  // Fits alone, but not with the text already attached.
  pick(['a'.repeat(MAX_QUESTION_CHARS - 1), 'long.txt'])
  await expect.poll(() => assistantState.error).toBe(language.assistant.questionTooLong(MAX_QUESTION_CHARS))
  expect(target.textContent).not.toContain('long.txt')
})

it('keeps the API draft and conversation separate when switching to ChatGPT and signing out', async () => {
  const target = await openWithDraft()
  await choose(language.settings)
  expect(target.querySelector('textarea')?.closest('[inert]')).toBeTruthy()
  button('ChatGPT').click()
  await expect.poll(() => target.querySelector('textarea')?.value).toBe('')
  button(language.assistant.signOut).click()
  await expect.poll(() => target.textContent).toContain(language.assistant.signIn)
  button('API').click()
  button(language.assistant.backToChat).click()
  await tick()
  expect(target.querySelector('textarea')?.value).toBe('draft')
  expect(target.textContent).toContain('sample')
})

it('clears the chat and draft only after confirmation and lets users resume the session', async () => {
  const target = await openWithDraft()
  assistantState.session.title = 'past title'
  await choose(language.assistant.newSession)
  alertState.confirmations.at(-1).complete(false)
  await tick()
  expect(target.textContent).toContain('sample')
  expect(target.querySelector('textarea')?.value).toBe('draft')
  await choose(language.assistant.newSession)
  alertState.confirmations.at(-1).complete(true)
  await expect.poll(() => target.textContent).not.toContain('sample')
  expect(target.querySelector('textarea')?.value).toBe('')
  await choose(language.assistant.previousSessions)
  const past = [...target.querySelectorAll('button')].find(el => el.textContent.includes('past title'))!
  past.click()
  await tick()
  expect(button(language.menu)).toBeTruthy()
  expect(target.textContent).toContain('sample')
})

it('removes a confirmed deletion from the previous sessions list', async () => {
  const target = await openDialog()
  resetConversation()
  await tick()
  await choose(language.assistant.previousSessions)
  button(language.assistant.deleteSession).click()
  alertState.confirmations.at(-1).complete(true)
  await expect.poll(() => target.textContent).toContain(language.assistant.noPreviousSessions)
})

it('keeps the checkbox in sync when undo fails and allows reapplying after undo', async () => {
  const card = DBState.db.characters[0]
  card.desc = 'before'
  card.additionalAssets = [['sample', 'assets/sample.png', 'png']]
  const proposals: Proposal[] = []
  const tool = createInspector(null, () => ({ card, db: DBState.db }), vi.fn(), proposals, vi.fn())
  tool('list', { section: 'profile' })
  tool('propose_edit', { target: 'profile.desc', value: 'after' })
  tool('propose_add', { kind: 'lorebook', value: '{"content":"sample"}' })
  tool('list', { section: 'assets' })
  tool('propose_remove', { target: 'assets.card.0' })
  const target = await openDialog({ role: 'assistant', sent: '', shown: '', proposals })
  const box = target.querySelector<HTMLButtonElement>('[role="checkbox"]')!
  async function toggle(expected: string, checked: boolean) {
    box.click()
    await expect.poll(() => box.getAttribute('aria-checked')).toBe(String(checked))
    expect(card.desc).toBe(expected)
  }
  await toggle('after', true)
  card.desc = 'external'
  await toggle('external', true)
  await expect.poll(() => target.textContent).toContain(language.assistant.revertFailed)
  card.desc = 'after'
  await toggle('before', false)
  expect(target.textContent).not.toContain(language.assistant.revertFailed)
  await toggle('after', true)
  await toggle('before', false)
  for (const [label, length] of [
    [language.assistant.applyAll, 1],
    [language.assistant.revertAll, 0],
    [language.assistant.applyAll, 1],
  ] as const) {
    button(label).click()
    await expect
      .poll(() => [card.globalLore.length, card.additionalAssets.length, card.desc])
      .toEqual([length, 1 - length, length ? 'after' : 'before'])
  }
})

it('names the target of a proposal and opens its room only for changes that need it', async () => {
  const card = DBState.db.characters[0]
  card.name = 'Sample card'
  DBState.db.characters.push(createBlankChar())
  const apply = vi.fn(async () => () => true)
  const at = { characterId: card.chaId, roomId: card.chats[0].id, scope: 'card' as const }
  const change = { kind: 'edit' as const, before: '', after: 'y', status: 'pending' as const, at, apply }
  const target = await openDialog({
    role: 'assistant',
    sent: '',
    shown: 'reply',
    proposals: [
      { ...change, target: 'profile.desc' },
      { ...change, target: 'toggles.0.live' },
    ],
  })
  const input = target.querySelector('textarea')!
  input.value = 'draft'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  selectCharacter(1)
  await tick()
  expect(target.textContent).toContain('reply')
  expect(input.value).toBe('draft')
  const [box, toggle] = target.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')
  expect(target.textContent).toContain('Sample card')
  box.click()
  await expect.poll(() => box.getAttribute('aria-checked')).toBe('true')
  expect(getCurrentCharacter()).not.toBe(card)
  // Live toggles belong to the open room, so this one opens its room first.
  const asked = alertState.confirmations.length
  toggle.click()
  await expect.poll(() => alertState.confirmations.length).toBeGreaterThan(asked)
  expect(apply).toHaveBeenCalledTimes(1)
  alertState.confirmations.at(-1).complete(true)
  await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('true')
  expect(getCurrentCharacter()).toBe(card)
})

it('goes to the room or settings page a proposal or image is for', async () => {
  const card = DBState.db.characters[0]
  card.name = 'Sample card'
  card.chats[0].name = 'Sample room'
  DBState.db.characters.push(createBlankChar())
  const at = { characterId: card.chaId, roomId: card.chats[0].id }
  const change = { kind: 'edit' as const, before: '', after: 'y', status: 'pending' as const }
  const target = await openDialog({
    role: 'assistant',
    sent: '',
    shown: 'reply',
    proposals: [
      { ...change, target: 'settings.display.hideAllImages', at },
      { ...change, target: 'lorebook.module.0.content', at },
    ],
    images: [{ prompt: 'sky', negative: '', messageId: 'image', status: 'pending', at: { ...at, scope: 'room' } }],
  })
  onTestFinished(() => void (uiState.settingsOpen = false))
  const link = (text: string) => [...target.querySelectorAll('button')].find(item => item.textContent.includes(text))
  link(language.hideAllImages).click()
  expect(uiState.settingsOpen).toBe(true)
  expect(settingsMenu.index).toBe(SettingsRoute.Display)
  link(language.module.plural).click()
  expect(settingsMenu).toMatchObject({ index: SettingsRoute.Addons, addon: 1 })
  selectCharacter(1)
  link('Sample card · Sample room').click()
  expect(uiState.settingsOpen).toBe(false)
  expect(getCurrentCharacter()).toBe(card)
})
