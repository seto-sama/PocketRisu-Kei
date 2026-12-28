// @vitest-environment happy-dom
import type { ChatScrollController } from './chatScroll'
import { requestImmediateSave } from '../../ts/storage/databaseSave.svelte'
import { setChatPage } from '../../ts/storage/chatSelection.svelte'
import { deleteSwipeWithUndo } from '../../ts/chatUndo'

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

const scriptMocks = vi.hoisted(() => ({
  previewOutputScripts: vi.fn(async (_char: unknown, value: string) => value),
}))
const parserMocks = vi.hoisted(() => ({
  ParseMarkdown: vi.fn(async (value: string) => value),
  imagePreloadingEnabled: false,
  preloadInlayAssets: vi.fn(() => Promise.resolve()),
  preloadInlayAssetsWhenNear: vi.fn((_element: HTMLElement, _sources: string[]) => () => {}),
  preloadRenderedChatImages: vi.fn((html: string) => Promise.resolve(html)),
  prepareMarkdownSource: vi.fn(async (value: string) => value),
  renderPreparedMarkdown: vi.fn(async (value: string) => value),
}))

const interactionMocks = vi.hoisted(() => ({
  runLuaInteractionTrigger: vi.fn(),
}))
const alertMocks = vi.hoisted(() => ({
  alertConfirmMulti: vi.fn(),
}))
const translatorMocks = vi.hoisted(() => ({
  recoveryKey: vi.fn<() => string | null>(() => null),
  recover: vi.fn(async (_cache: unknown, _options: { onSnapshot?: (text: string) => void }) => {}),
  cacheRevision: 0,
  cacheListeners: new Set<(key: string | null) => void>(),
  copyLLMCache: vi.fn(async (_sourceKey: string, _targetKey: string) => false),
  getLLMCache: vi.fn(async (_key: string) => null as string | null),
  setLLMCache: vi.fn(async (_key: string, _value: string, _options?: { undo?: boolean }) => {}),
  translateHTML: vi.fn(
    async (
      value: string,
      _reverse?: boolean,
      _character?: unknown,
      _chatId?: number,
      _regenerate?: boolean,
      _signal?: AbortSignal,
      _onSnapshot?: (text: string) => void,
    ) => value,
  ),
}))

vi.mock('src/ts/gui/breakpoints', () => ({
  mdViewport: { current: true },
  lgViewport: { current: true },
  isTouchDevice: { current: false },
}))
vi.mock('src/ts/storage/databaseSave.svelte', () => ({ requestImmediateSave: vi.fn(async () => {}) }))
vi.mock('src/ts/process/scriptings', () => interactionMocks)
vi.mock('src/ts/process/scripts', () => ({
  risuChatParser: (value: string) => value,
  parseChatDisplayMessage: (value: string) => value,
  previewOutputScripts: scriptMocks.previewOutputScripts,
}))
vi.mock('src/ts/process/triggers', () => ({ runTrigger: vi.fn() }))
vi.mock('src/ts/process/tts', () => ({ sayTTS: vi.fn() }))
vi.mock('src/ts/util', () => ({
  getUserIcon: () => '',
  getUserName: () => 'User',
  getPersonaPrompt: () => '',
  pickHashRand: () => 0,
  sleep: async () => {},
  sortableOptions: {},
}))
vi.mock('../../lang', () => ({
  language: new Proxy(
    { edit: 'Edit' },
    {
      get(target, property: string) {
        return property in target ? target[property as keyof typeof target] : property
      },
    },
  ),
}))
vi.mock('../../ts/alert.svelte', () => ({
  alertClear: vi.fn(),
  alertConfirm: vi.fn(),
  alertConfirmMulti: alertMocks.alertConfirmMulti,
  alertInput: vi.fn(),
  alertRequestData: vi.fn(),
  alertWait: vi.fn(),
  notifyError: vi.fn(),
  notifyInfo: vi.fn(),
  notifySuccess: vi.fn(),
  alertError: vi.fn(),
}))
vi.mock('../../ts/parser/parser', () => ({
  ParseMarkdown: parserMocks.ParseMarkdown,
  postTranslationParse: (value: string) => value,
  prepareMarkdownSource: parserMocks.prepareMarkdownSource,
  renderPreparedMarkdown: parserMocks.renderPreparedMarkdown,
}))
vi.mock('../../ts/parser/imageNotice', () => ({ replaceBrokenChatImage: vi.fn() }))
vi.mock('../../ts/parser/chatAssets.svelte', () => ({ resolveBareAssetImages: vi.fn(async () => false) }))
vi.mock('../../ts/parser/chatImagePreload', () => ({
  isChatImagePreloadingEnabled: () => parserMocks.imagePreloadingEnabled,
  preloadRenderedChatImages: parserMocks.preloadRenderedChatImages,
}))
vi.mock('../../ts/parser/inlayRender', () => ({
  preloadInlayAssets: parserMocks.preloadInlayAssets,
  preloadInlayAssetsWhenNear: parserMocks.preloadInlayAssetsWhenNear,
  resolveInlayPlaceholders: vi.fn(() => () => {}),
}))
vi.mock('../../ts/parser/htmlSanitize', () => ({ trimMarkdown: (value: string) => value }))
vi.mock('../../ts/translator/translationCache', () => ({
  copyLLMCache: translatorMocks.copyLLMCache,
  getLLMCache: translatorMocks.getLLMCache,
  getLLMTranslationCacheRevision: () => translatorMocks.cacheRevision,
  setLLMCache: async (key: string, value: string, options?: { undo?: boolean }) => {
    await translatorMocks.setLLMCache(key, value, options)
    translatorMocks.cacheRevision += 1
    translatorMocks.cacheListeners.forEach(listener => listener(key))
  },
  subscribeLLMTranslationCache: (listener: (key: string | null) => void) => {
    translatorMocks.cacheListeners.add(listener)
    return () => translatorMocks.cacheListeners.delete(listener)
  },
}))
vi.mock('../../ts/translator/translator', () => ({
  translateHTML: translatorMocks.translateHTML,
  applyEdittransRegex: (text: string) => text,
}))
vi.mock('src/ts/process/modules', () => ({ getModules: () => [], getModuleLorebooks: () => [] }))
vi.mock('src/ts/imageGeneration/addInlayToCharacter', () => ({
  addGeneratedInlayToCharacter: vi.fn(),
  GeneratedInlayAssetError: class GeneratedInlayAssetError extends Error {},
}))
vi.mock('src/ts/characters', () => ({ getCharImage: (value: string) => value }))
vi.mock('src/ts/process/revenant/auxiliary', async importOriginal => ({
  ...(await importOriginal<typeof import('src/ts/process/revenant/auxiliary')>()),
  acknowledgeRecoverableTranslation: async () => {},
  getRecoverableTranslationCacheKeyForTarget: translatorMocks.recoveryKey,
  isRecoverableTranslationSnapshotLoaded: () => true,
  subscribeRecoverableTranslations: () => () => {},
}))
vi.mock('src/ts/process/revenant/recovery', async () => ({
  configureRevenantGenerationChatRecovery: () => {},
  ...(await vi.importActual<typeof import('src/ts/process/revenant/recovery/chatTranslationRecovery.svelte')>(
    'src/ts/process/revenant/recovery/chatTranslationRecovery.svelte',
  )),
}))
vi.mock('src/ts/process/revenant/recovery/translationRecovery', () => ({
  recoverRevenantTranslationJobs: translatorMocks.recover,
}))

import { flushSync, mount, tick, unmount, type ComponentProps } from 'svelte'
import Chat from './Chat.svelte'
import { chatBackgroundKey } from './chatBackground'
import BackgroundDom from './BackgroundDom.svelte'
import Chats from './Chats.svelte'
import {
  DBState,
  invalidateChatMessageRender,
  invalidateDisplay,
  overlayState,
  selectCharacter,
} from 'src/ts/stores.svelte'
import type { character, Message } from 'src/ts/storage/database.svelte'
import { displayChatTextItems } from 'src/ts/setting/displaySettingsData.svelte'
import { normalizeMessageActions } from 'src/ts/messageActions'
import PopupMenuHost from '../UI/PopupMenuHost.svelte'
import { setSettingValue } from 'src/ts/setting/utils'
import { renderHighlightableMarkdown } from 'src/ts/parser/markdownRender'

const componentCleanups = new Set<() => Promise<void>>()

function trackComponent(component: Parameters<typeof unmount>[0]) {
  const destroy = async () => {
    componentCleanups.delete(destroy)
    await unmount(component)
  }
  componentCleanups.add(destroy)
  return destroy
}

beforeEach(({ task }) => {
  selectCharacter(0)
  invalidateDisplay()
  parserMocks.imagePreloadingEnabled = false
  parserMocks.ParseMarkdown.mockImplementation(async (value: string) => value)
  scriptMocks.previewOutputScripts.mockImplementation(async (_char: unknown, value: string) => value)
  parserMocks.preloadInlayAssets.mockResolvedValue()
  parserMocks.preloadRenderedChatImages.mockImplementation(async (html: string) => html)
  parserMocks.prepareMarkdownSource.mockImplementation(async (value: string) => value)
  parserMocks.renderPreparedMarkdown.mockImplementation(async (value: string) => value)
  translatorMocks.cacheRevision = 0
  translatorMocks.cacheListeners.clear()
  translatorMocks.getLLMCache.mockResolvedValue(null)
  translatorMocks.copyLLMCache.mockResolvedValue(false)
  translatorMocks.setLLMCache.mockImplementation(async (_key: string, _value: string) => {})
  translatorMocks.translateHTML.mockImplementation(async (value: string) => value)
  DBState.db = {
    theme: 'standardRisu',
    language: 'en',
    translator: '',
    translatorType: '',
    showPreviousChatSwipeButtons: false,
    useStreaming: false,
    zoomsize: 100,
    lineHeight: 1.25,
    messageActions: normalizeMessageActions([]),
    characters: [
      {
        chaId: 'character-1',
        name: 'Character',
        image: 'character.png',
        largePortrait: false,
        chats: [
          {
            id: task.id,
            message: [{ role: 'user', data: 'User message', chatId: 'message-0' }],
            bookmarks: [],
          },
        ],
      },
    ],
  } as unknown as typeof DBState.db
})

afterEach(async () => {
  await Promise.all([...componentCleanups].map(cleanup => cleanup()))
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  interactionMocks.runLuaInteractionTrigger.mockReset()
  alertMocks.alertConfirmMulti.mockReset()
  vi.clearAllMocks()
})

function setMessages(messages: Message[]) {
  DBState.db.characters[0].chats[0].message = messages
}

function mountChat(props: Partial<ComponentProps<typeof Chat>> = {}, context?: Map<unknown, unknown>) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const component = mount(Chat, {
    target,
    context,
    props: {
      name: 'User',
      role: 'user',
      idx: 0,
      ...props,
      get message() {
        return props.message ?? 'User message'
      },
      get totalLength() {
        return props.totalLength ?? 2
      },
    },
  })
  return { target, destroy: trackComponent(component) }
}
type ChatsProps = ComponentProps<typeof Chats>
type LiveChatsProps = Pick<
  ChatsProps,
  'messages' | 'messageIndexOffset' | 'loadPages' | 'roomIsStreaming' | 'roomIsResponding'
>

function mountChats(messages: Message[], props: Partial<ChatsProps> = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  // Keep each prop raw: tests mutate messages in place and update props independently.
  let liveMessages = $state.raw(messages)
  let messageIndexOffset = $state.raw(props.messageIndexOffset ?? 0)
  let loadPages = $state.raw(props.loadPages ?? 30)
  let roomIsStreaming = $state.raw(props.roomIsStreaming)
  let roomIsResponding = $state.raw(props.roomIsResponding)
  const component = mount(Chats, {
    target,
    props: {
      currentCharacter: DBState.db.characters[0] as character,
      chatRoomId: DBState.db.characters[0].chats[0].id!,
      onReroll: () => {},
      currentUsername: 'User',
      userIcon: 'user.png',
      ...props,
      get messages() {
        return liveMessages
      },
      get messageIndexOffset() {
        return messageIndexOffset
      },
      get loadPages() {
        return loadPages
      },
      get roomIsStreaming() {
        return roomIsStreaming
      },
      get roomIsResponding() {
        return roomIsResponding
      },
    },
  })
  flushSync()
  trackComponent(component)
  const update = (next: Partial<LiveChatsProps>) => {
    if (next.messages) liveMessages = next.messages
    if (next.messageIndexOffset !== undefined) messageIndexOffset = next.messageIndexOffset
    if (next.loadPages !== undefined) loadPages = next.loadPages
    if ('roomIsStreaming' in next) roomIsStreaming = next.roomIsStreaming
    if ('roomIsResponding' in next) roomIsResponding = next.roomIsResponding
  }
  return { target, update }
}

function useLlmTranslator(settings: Partial<typeof DBState.db> = {}) {
  Object.assign(DBState.db, { translator: 'en', translatorType: 'llm', ...settings })
}

function useLastOutputAutoTranslate(settings: Partial<typeof DBState.db> = {}) {
  useLlmTranslator({
    language: 'ko',
    translator: 'ko',
    autoTranslate: true,
    autoTranslateLastOutputOnly: true,
    autoTranslateCachedOnly: false,
    ...settings,
  })
  translatorMocks.translateHTML.mockImplementation(async (value: string) => `Translated ${value}`)
}

function useTranslationCache(entries: [string, string][] = []) {
  const cache = new Map(entries)
  translatorMocks.getLLMCache.mockImplementation(async key => cache.get(key) ?? null)
  translatorMocks.setLLMCache.mockImplementation(async (key, value) => {
    cache.set(key, value)
  })
  translatorMocks.copyLLMCache.mockImplementation(async (sourceKey, targetKey) => {
    const cached = cache.get(sourceKey)
    if (cached === undefined) return false
    cache.set(targetKey, cached)
    return true
  })
  translatorMocks.translateHTML.mockImplementation(async source => {
    const translated = cache.get(source) ?? `Translated ${source}`
    cache.set(source, translated)
    return translated
  })
  return cache
}

function pendingTranslation() {
  let signal: AbortSignal | undefined
  let publish!: (text: string) => void
  let finish!: (text: string) => void
  translatorMocks.translateHTML.mockImplementationOnce((...args) => {
    signal = args[5]
    publish = args[6]!
    return new Promise<string>((resolve, reject) => {
      finish = resolve
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
  })
  return {
    started: () => expect.poll(() => finish).toBeTypeOf('function'),
    publish: (text: string) => publish(text),
    finish: (text: string) => finish(text),
    aborted: () => signal?.aborted,
  }
}

async function waitForText(target: Element, text: string, hidden?: string) {
  await expect
    .poll(() => {
      const content = target.textContent ?? ''
      return { shown: content.includes(text), hidden: hidden !== undefined && content.includes(hidden) }
    })
    .toEqual({ shown: true, hidden: false })
}

async function setEditorText(editor: HTMLTextAreaElement, text: string) {
  editor.value = text
  editor.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}

describe('Chat and Chats', () => {
  it('applies a custom quote change to a mounted message and its cached remount', async () => {
    DBState.db.unformatQuotes = false
    DBState.db.blockquoteStyling = false
    DBState.db.customQuotes = true
    DBState.db.customQuotesData = ['«', '»', '‹', '›']
    parserMocks.renderPreparedMarkdown.mockImplementation(renderHighlightableMarkdown)
    const props = {
      message: '"Dialogue."',
      renderCacheKey: 'room:quote-settings',
    }
    const { target, destroy } = mountChat(props)
    await waitForText(target, '«Dialogue.»')
    const setting = displayChatTextItems.find(item => item.id === 'display.leadingDoubleQuote')!
    setSettingValue(setting, '《', { db: DBState.db })
    await waitForText(target, '《Dialogue.»', '«Dialogue.»')
    await destroy()
    const remounted = mountChat(props)
    await waitForText(remounted.target, '《Dialogue.»', '«Dialogue.»')
  })

  it.each([
    { translateBeforeHTMLFormatting: false, showTranslationWithSource: false },
    { translateBeforeHTMLFormatting: true, showTranslationWithSource: true },
    { translateBeforeHTMLFormatting: true, showTranslationWithSource: false },
  ])('preserves reading position across a rewritten preview and final translation with %o', async settings => {
    useLlmTranslator({ ...settings, showTranslationLoading: false })
    const translation = pendingTranslation()
    const swaps: string[][] = []
    const scroll: Partial<ChatScrollController> = {
      preserveVisibleElement(message, { followLayout } = {}) {
        const body = message.querySelector('.chattext')!
        const before = body.textContent.trim()
        return () => {
          if (followLayout) swaps.push([before, body.textContent.trim()])
        }
      },
      preserveElementPosition: () => () => {},
    }
    const { target } = mountChat({
      renderCacheKey: 'room:stream-translation',
      getScrollController: () => scroll as ChatScrollController,
    })
    await waitForText(target, 'User message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
    await translation.started()
    expect(target.textContent).toContain('User message')
    expect(target.querySelector('[data-chat-translation-loading]')).toBeNull()
    const figure = '<div><input type="checkbox"><div data-inlay-viewer-id="a"><img src="a.png"></div></div>'
    translation.publish(figure + '<p class="pending">Partial</p>')
    await waitForText(target, 'Partial', 'User message')
    const image = target.querySelector('.chattext img')!
    target.querySelector<HTMLInputElement>('.chattext input')!.checked = true
    translation.publish(figure + '<p>Partial translation</p>')
    await waitForText(target, 'Partial translation')
    expect(target.querySelector('[data-chat-translation-loading]')).toBeNull()
    translation.publish('<p>Preface</p>' + figure + '<p>Partial translation</p>')
    await waitForText(target, 'Preface')
    expect(image.isConnected).toBe(true)
    expect(target.querySelector<HTMLInputElement>('.chattext input')!.checked).toBe(true)
    translation.finish('Complete translation')
    await waitForText(target, 'Complete translation', 'Partial translation')
    expect(swaps).toEqual([
      ['Partial translation', 'PrefacePartial translation'],
      ['PrefacePartial translation', expect.stringContaining('Complete translation')],
    ])
  })

  it.each(['google', 'llm'])('keeps translation toggles and cached remounts usable with %s', async translator => {
    const translation = 'Cached translation'
    if (translator === 'llm') {
      useLlmTranslator({ showTranslationLoading: true })
      useTranslationCache([['User message', translation]])
    } else {
      DBState.db.translator = 'google'
      DBState.db.translatorType = 'google'
      translatorMocks.translateHTML.mockResolvedValue(translation)
    }
    const { target: firstTarget, destroy } = mountChat({ renderCacheKey: `room:${translator}` })
    await waitForText(firstTarget, 'User message')
    for (const [shown, hidden] of [
      [translation, 'User message'],
      ['User message', translation],
      [translation, 'User message'],
    ]) {
      firstTarget.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
      await waitForText(firstTarget, shown, hidden)
    }
    await destroy()
    firstTarget.remove()
    const { target } = mountChat({ renderCacheKey: `room:${translator}` })
    await waitForText(target, translation)
    const translateButton = target.querySelector<HTMLButtonElement>('.button-icon-translate')!
    expect(translateButton.disabled).toBe(false)
    expect(target.querySelector<HTMLButtonElement>('.button-icon-edit')?.disabled).toBe(false)
    translateButton.click()
    await waitForText(target, 'User message', translation)
  })

  it('enters the original-message editor after one edit click', async () => {
    const { target } = mountChat()
    await tick()
    expect(target.querySelector('.message-edit-area')).toBeNull()
    target.querySelector<HTMLButtonElement>('.button-icon-edit')?.click()
    await tick()
    const editor = target.querySelector<HTMLTextAreaElement>('.message-edit-area')
    expect(editor).not.toBeNull()
    expect(editor?.value).toBe('User message')
    await setEditorText(editor!, 'Edited user message')
    target.querySelector<HTMLButtonElement>('.button-icon-edit')?.click()
    await tick()
    expect(DBState.db.characters[0].chats[0].message[0].data).toBe('Edited user message')
    expect(target.querySelector('.message-edit-area')).toBeNull()
  })

  it('edits the message buttons from a right-click on the menu button', async () => {
    trackComponent(mount(PopupMenuHost, { target: document.body }))
    const { target } = mountChat()
    await tick()
    const menuButton = target.querySelector<HTMLButtonElement>('.button-icon-menu')!
    const items = (role: string) => [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)]
    const labels = (role: string) => items(role).map(item => item.textContent.trim())
    const rightClick = async () => {
      menuButton.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      await tick()
    }
    menuButton.click()
    await tick()
    expect(labels('menuitem')).toContain('branch')
    expect(labels('menuitem')).not.toContain('delete')

    await rightClick()
    // Actions this message cannot use are listed too, so none cross a divider unseen.
    expect(labels('menuitemcheckbox')).toEqual(expect.arrayContaining(['translate', 'TTS']))
    items('menuitemcheckbox')
      .find(item => item.textContent.trim() === 'Edit')!
      .click()
    await rightClick()
    expect(menuButton.getAttribute('aria-expanded')).toBe('false')

    // Hotkeys still click the hidden button, and the toolbar shows it until the edit ends.
    const editButton = () => target.querySelector<HTMLButtonElement>('.button-icon-edit')!
    expect(editButton().closest('[hidden]')).toBeTruthy()
    editButton().click()
    await expect.poll(() => target.querySelector('textarea')).toBeTruthy()
    expect(editButton().closest('[hidden]')).toBeNull()
  })

  it('locks controls only for the message owned by generation', async () => {
    const messages: Message[] = [
      {
        role: 'char',
        data: 'previous',
        chatId: 'previous',
        swipes: ['one', 'two'],
        swipeId: 0,
        isRecovering: true,
      },
      { role: 'user', data: 'question', chatId: 'question' },
      { role: 'char', data: 'streaming', chatId: 'generated' },
    ]
    setMessages(messages)
    const { target } = mountChats(messages, {
      roomIsStreaming: true,
      roomIsResponding: true,
    })
    await waitForText(target, 'question')
    const rendered = target.querySelectorAll('.chat-message-container')
    expect(rendered[0].querySelector<HTMLButtonElement>('.button-icon-edit')?.disabled).toBe(false)
    expect(rendered[2].querySelector<HTMLButtonElement>('.button-icon-edit')?.disabled).toBe(true)
    expect(rendered[2].querySelector<HTMLButtonElement>('.button-icon-reroll')?.closest('fieldset')?.disabled).toBe(
      true,
    )
    rendered[0].querySelector<HTMLButtonElement>('.button-icon-edit')?.click()
    await expect
      .poll(() => rendered[0].querySelector<HTMLTextAreaElement>('.message-edit-area')?.value)
      .toBe('previous')
  })

  it.each([
    { imageRerollingMessageId: null, locked: false },
    { imageRerollingMessageId: 'image-message', locked: true },
  ])(
    'keeps historical image rerolls separate from text swipes (image locked: $locked)',
    async ({ imageRerollingMessageId, locked }) => {
      const messages: Message[] = [
        {
          role: 'char',
          data: '{{inlayed::image-1}}',
          kind: 'imageGeneration',
          chatId: 'image-message',
        },
        { role: 'char', data: 'historical text', chatId: 'historical-text' },
        { role: 'user', data: 'question', chatId: 'question' },
        { role: 'char', data: 'latest response', chatId: 'latest-response' },
      ]
      setMessages(messages)
      DBState.db.showPreviousChatSwipeButtons = false
      const onReroll = vi.fn()
      const { target } = mountChats(messages, {
        onReroll,
        imageRerollingMessageId,
      })
      await waitForText(target, 'latest response')
      const rendered = target.querySelectorAll('.chat-message-container')
      expect(rendered[1].querySelector('.button-icon-reroll')).toBeNull()
      const imageRerollButtons = rendered[0].querySelectorAll<HTMLButtonElement>('.button-icon-reroll')
      expect(imageRerollButtons[0].closest('fieldset')?.disabled).toBe(locked)
      expect(rendered[3].querySelector<HTMLButtonElement>('.button-icon-reroll')?.closest('fieldset')?.disabled).toBe(
        false,
      )
      if (!locked) {
        imageRerollButtons[imageRerollButtons.length - 1].click()
        await expect.poll(() => onReroll).toHaveBeenCalledWith(0)
      }
    },
  )

  it.each([true, false])('rejoins an unfinished translation with loading blur %s', async showTranslationLoading => {
    useLlmTranslator({ autoTranslate: true, showTranslationLoading })
    const cache = useTranslationCache()
    translatorMocks.recoveryKey.mockReturnValueOnce('User message')
    let finish!: () => void
    translatorMocks.recover.mockImplementationOnce(
      (_cache, options) =>
        new Promise<void>(resolve => {
          finish = resolve
          options.onSnapshot?.('Partial translation')
        }),
    )
    const { target } = mountChats(DBState.db.characters[0].chats[0].message)
    await expect.poll(() => finish).toBeTypeOf('function')
    if (showTranslationLoading) {
      expect(target.querySelector('[data-chat-translation-loading]')?.textContent).toContain('User message')
    } else {
      await waitForText(target, 'Partial translation', 'User message')
    }
    cache.set('User message', 'Recovered translation')
    finish()
    await waitForText(target, 'Recovered translation', 'User message')
  })

  it('keeps the translation preview through a re-render and restores the original on cancel', async () => {
    useLlmTranslator({ showTranslationLoading: false })
    const translation = pendingTranslation()
    const { target } = mountChats(DBState.db.characters[0].chats[0].message)
    await waitForText(target, 'User message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
    await translation.started()
    translation.publish('Partial translation')
    await waitForText(target, 'Partial translation', 'User message')
    invalidateDisplay()
    flushSync()
    expect(target.textContent).toContain('Partial translation')
    expect(target.textContent).not.toContain('User message')
    await expect.poll(() => target.querySelector('[aria-label="cancel"]')).not.toBeNull()
    target.querySelector<HTMLButtonElement>('[aria-label="cancel"]')!.click()
    await waitForText(target, 'User message', 'Partial translation')
  })

  it('keeps the preview of a first render that is replaced before it finishes', async () => {
    useLlmTranslator({ autoTranslate: true, autoTranslateCachedOnly: false, showTranslationLoading: false })
    const translation = pendingTranslation()
    const { target } = mountChats(DBState.db.characters[0].chats[0].message)
    await translation.started()
    translation.publish('Partial translation')
    await waitForText(target, 'Partial translation', 'User message')
    const shown: string[] = []
    const observer = new MutationObserver(() => shown.push(target.textContent ?? ''))
    observer.observe(target, { childList: true, subtree: true, characterData: true })
    invalidateDisplay()
    flushSync()
    translation.publish('Updated preview')
    await waitForText(target, 'Updated preview')
    translation.finish('Complete translation')
    await waitForText(target, 'Complete translation', 'Updated preview')
    observer.disconnect()
    expect(shown.filter(text => text.includes('User message'))).toEqual([])
  })

  it('keeps another message editable while an LLM translation is pending', async () => {
    useLlmTranslator()
    let finishTranslation!: () => void
    translatorMocks.translateHTML.mockImplementationOnce(async (value: string) => {
      await new Promise<void>(resolve => (finishTranslation = resolve))
      return `Translated ${value}`
    })
    const messages: Message[] = [
      { role: 'user', data: 'First message', chatId: 'first-message' },
      { role: 'char', data: 'Second message', chatId: 'second-message' },
    ]
    setMessages(messages)
    const { target } = mountChats(messages, {
      loadPages: 2,
    })
    await waitForText(target, 'Second message')
    const rendered = target.querySelectorAll('.chat-message-container')
    rendered[0].querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await expect.poll(() => finishTranslation).toBeTypeOf('function')
    const otherEditButton = rendered[1].querySelector<HTMLButtonElement>('.button-icon-edit')
    expect(otherEditButton?.disabled).toBe(false)
    otherEditButton?.click()
    await tick()
    expect(rendered[1].querySelector<HTMLTextAreaElement>('.message-edit-area')?.value).toBe('Second message')
    finishTranslation()
    await waitForText(rendered[0], 'Translated First message')
  })

  it('waits until streaming completes before evaluating last-output auto translation', async () => {
    useLastOutputAutoTranslate({ useStreaming: true })
    const streamingMessage: Message = {
      role: 'char',
      data: 'Streaming assistant output',
      chatId: 'streaming-output',
    }
    setMessages([streamingMessage])
    const { target, update } = mountChats([streamingMessage], {
      roomIsStreaming: true,
      roomIsResponding: true,
    })
    await expect.poll(() => target.textContent).toContain('Streaming assistant output')
    expect(translatorMocks.translateHTML).not.toHaveBeenCalled()
    update({
      messages: [streamingMessage],
      roomIsStreaming: false,
      roomIsResponding: false,
    })
    await waitForText(target, 'Translated Streaming assistant output')
  })

  it('does not restart auto translation after one explicit cancellation', async () => {
    useLlmTranslator({ autoTranslate: true, autoTranslateCachedOnly: false })
    const translation = pendingTranslation()
    const { target } = mountChat({ renderCacheKey: 'room:auto-translation-cancel' })
    await expect.poll(() => target.querySelector('[aria-label="cancel"]')).not.toBeNull()
    translatorMocks.translateHTML.mockClear()
    target.querySelector<HTMLButtonElement>('[aria-label="cancel"]')!.click()
    await vi.waitFor(() => {
      expect(translation.aborted()).toBe(true)
      expect(target.querySelector<HTMLButtonElement>('.button-icon-translate')?.disabled).toBe(false)
      expect(target.querySelector<HTMLButtonElement>('.button-icon-edit')?.disabled).toBe(false)
    })
    await waitForText(target, 'User message')
    window.dispatchEvent(new Event('pageshow'))
    target.querySelector<HTMLButtonElement>('.button-icon-edit')!.click()
    await tick()
    expect(target.querySelector<HTMLTextAreaElement>('.message-edit-area')?.value).toBe('User message')
    expect(translatorMocks.translateHTML).not.toHaveBeenCalled()
  })

  it.each(['Fresh background translation', null])(
    'reconciles a resumed translation with cache result %s',
    async restored => {
      let visibilityState: DocumentVisibilityState = 'hidden'
      vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState)
      useLlmTranslator()
      const cache = useTranslationCache()
      const { target } = mountChat({ renderCacheKey: `room:resume-${restored}` })
      await waitForText(target, 'User message')
      target.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
      await waitForText(target, 'Translated User message')
      if (restored) cache.set('User message', restored)
      else cache.clear()
      translatorMocks.cacheRevision += 1
      visibilityState = 'visible'
      window.dispatchEvent(new Event('pageshow'))
      await waitForText(target, restored ?? 'User message', 'Translated User message')
      expect(target.querySelector<HTMLButtonElement>('.button-icon-translate')?.disabled).toBe(false)
      expect(target.querySelector<HTMLButtonElement>('.button-icon-edit')?.disabled).toBe(false)
      if (restored) {
        target.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
        await waitForText(target, 'User message', restored)
      }
      target.querySelector<HTMLButtonElement>('.button-icon-edit')!.click()
      await tick()
      expect(target.querySelector<HTMLTextAreaElement>('.message-edit-area')?.value).toBe('User message')
    },
  )

  it('updates the visible LLM translation through full and partial edits', async () => {
    useLlmTranslator({ enableBlockPartialEdit: true })
    const cache = useTranslationCache([['User message', 'Translated user message']])
    const { target } = mountChat({
      renderCacheKey: 'room:translated-edit',
    })
    await waitForText(target, 'User message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await waitForText(target, 'Translated user message')
    const editButton = target.querySelector<HTMLButtonElement>('.button-icon-edit')!
    editButton.click()
    await expect.poll(() => target.querySelector('.message-edit-area')).not.toBeNull()
    const editor = target.querySelector<HTMLTextAreaElement>('.message-edit-area')
    expect(editor?.value).toBe('Translated user message')
    await setEditorText(editor!, 'Edited translation')
    editButton.click()
    await expect.poll(() => target.querySelector('.message-edit-area')).toBeNull()
    await waitForText(target, 'Edited translation')
    expect(cache.get('User message')).toBe('Edited translation')
    target.querySelector('.risu-chat')!.dispatchEvent(
      new CustomEvent('risu-partial-edit-translation-save', {
        detail: { key: 'User message', data: 'Partially edited translation' },
      }),
    )
    await waitForText(target, 'Partially edited translation')
    expect(cache.get('User message')).toBe('Partially edited translation')
    editButton.click()
    await expect
      .poll(() => target.querySelector<HTMLTextAreaElement>('.message-edit-area')?.value)
      .toBe('Partially edited translation')
    expect(DBState.db.characters[0].chats[0].message[0].data).toBe('User message')
  })

  it('keeps the cached translation after editing the original', async () => {
    useLlmTranslator({ clickToEdit: true })
    useTranslationCache([['User message', 'Translated user message']])
    const { target } = mountChat({
      renderCacheKey: 'room:linked-translation-edit',
    })
    await waitForText(target, 'User message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await waitForText(target, 'Translated user message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await waitForText(target, 'User message')
    target.querySelector<HTMLElement>('.text')?.click()
    await expect.poll(() => target.querySelector<HTMLTextAreaElement>('.message-edit-area')?.value).toBe('User message')
    const editor = target.querySelector<HTMLTextAreaElement>('.message-edit-area')!
    await setEditorText(editor, 'Edited user message')
    target.querySelector<HTMLButtonElement>('.button-icon-edit')?.click()
    await waitForText(target, 'Edited user message')
    expect(DBState.db.characters[0].chats[0].message[0].data).toBe('Edited user message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await waitForText(target, 'Translated user message')
  })

  it('saves to the original room if the user switches while copying a translation', async () => {
    useLlmTranslator()
    useTranslationCache([['User message', 'Translated user message']])
    const character = DBState.db.characters[0]
    const origin = character.chats[0]
    character.chats.push({ ...origin, id: 'other', message: [{ role: 'user', data: 'Other' }] })
    setChatPage(character, 0)
    const { target } = mountChat()
    await waitForText(target, 'User message')
    const edit = target.querySelector<HTMLButtonElement>('.button-icon-edit')!
    edit.click()
    await expect.poll(() => target.querySelector('.button-icon-keep-translation')).not.toBeNull()
    await setEditorText(target.querySelector('textarea')!, 'Revised')
    translatorMocks.copyLLMCache.mockImplementationOnce(async () => {
      setChatPage(character, 1)
      return true
    })
    edit.click()
    await expect.poll(() => origin.message[0].data).toBe('Revised')
    expect(character.chats[1].message[0].data).toBe('Other')
  })

  it('keeps the translation linked when a partial edit changes the original', async () => {
    useLlmTranslator({ enableDragPartialEdit: true })
    useTranslationCache([['User message', 'Translated user message']])
    const { target } = mountChat({ renderCacheKey: 'room:partial-linked-edit' })
    await waitForText(target, 'User message')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await waitForText(target, 'Translated user message')
    const saveOriginal = (data: string, translation?: { key: string; data: string }) => {
      const event = new CustomEvent('risu-partial-edit-original-save', {
        cancelable: true,
        detail: { data, translation },
      })
      target.querySelector('.risu-chat')!.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(saveOriginal('Edited user message')).toBe(true)
    await expect.poll(() => DBState.db.characters[0].chats[0].message[0].data).toBe('Edited user message')
    await waitForText(target, 'Translated user message')
    saveOriginal('Edited again', { key: 'Edited user message', data: 'Edited translation' })
    await waitForText(target, 'Edited translation')
    expect(DBState.db.characters[0].chats[0].message[0].data).toBe('Edited again')
  })

  it('keeps a translation edit scoped to its original swipe', async () => {
    useLlmTranslator()
    DBState.db.characters[0].chats[0].message[0] = {
      role: 'char',
      data: 'First swipe',
      chatId: 'message-0',
      swipes: ['First swipe', 'Second swipe'],
      swipeId: 0,
    }
    const cache = useTranslationCache([['First swipe', 'Translated first swipe']])
    const onSelectSwipe = vi.fn()
    const { target } = mountChat({
      message: 'First swipe',
      name: 'Character',
      role: 'char',
      totalLength: 1,
      rerollIcon: true,
      currentPage: 1,
      totalPages: 2,
      onSelectSwipe,
      renderCacheKey: 'room:swipe-edit',
    })
    await waitForText(target, 'First swipe')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await waitForText(target, 'Translated first swipe')
    target.querySelector<HTMLButtonElement>('.button-icon-edit')?.click()
    await expect.poll(() => target.querySelector('.message-edit-area')).not.toBeNull()
    const editor = target.querySelector<HTMLTextAreaElement>('.message-edit-area')!
    await setEditorText(editor, 'Edited first translation')
    const nextSwipeButton = target.querySelector<HTMLButtonElement>('.button-icon-reroll')!
    const translationButton = target.querySelector<HTMLButtonElement>('.button-icon-translate')!
    expect(translationButton.disabled).toBe(true)
    nextSwipeButton.click()
    translationButton.click()
    expect(onSelectSwipe).not.toHaveBeenCalled()
    expect(editor.value).toBe('Edited first translation')
    target.querySelector<HTMLButtonElement>('.button-icon-edit')?.click()
    await vi.waitFor(() => {
      expect(cache.get('First swipe')).toBe('Edited first translation')
      expect(target.querySelector('.message-edit-area')).toBeNull()
    })
    expect(cache.has('Second swipe')).toBe(false)
    expect(DBState.db.characters[0].chats[0].message[0].data).toBe('First swipe')
  })

  it('steps through swipes with wraparound and lists them with cached translations', async () => {
    useLlmTranslator()
    useTranslationCache([['one', '하나']])
    onTestFinished(() => {
      overlayState.commandPalette = null
    })
    const messages: Message[] = [
      {
        role: 'char',
        data: 'one',
        chatId: 'swiped',
        swipes: ['one', '<Thoughts>plan</Thoughts><b>two</b>', '<img src="three.png">'],
        swipeId: 0,
      },
    ]
    setMessages(messages)
    const onSelectSwipe = vi.fn()
    const { target } = mountChats(DBState.db.characters[0].chats[0].message, { onSelectSwipe })
    await waitForText(target, 'one')
    target.querySelector<HTMLButtonElement>('.button-icon-unreroll')!.click()
    expect(onSelectSwipe).toHaveBeenLastCalledWith(2, undefined)
    target.querySelector<HTMLButtonElement>('.button-icon-reroll')!.click()
    expect(onSelectSwipe).toHaveBeenLastCalledWith(1, undefined)
    target
      .querySelector('.swipe-counter')!
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(overlayState.commandPalette?.page).toMatchObject({
      scope: 'swipes',
      swipes: { originals: [{ text: 'one' }, { text: 'two' }, { text: '<img src="three.png">' }], current: 0 },
    })
    await expect
      .poll(() => overlayState.commandPalette?.page)
      .toMatchObject({ swipes: { translations: [{ text: '하나' }, null, null] } })
  })

  it('waits for module styles before showing inlays while text renders independently', async () => {
    const context = new Map([[chatBackgroundKey, {}]])
    const target = document.createElement('div')
    const css = '<style>[data-inlay-viewer-id] { max-width: 240px }</style>'
    DBState.db.characters[0].backgroundHTML = css
    let ready!: () => void
    parserMocks.ParseMarkdown.mockImplementationOnce(
      () =>
        new Promise<string>(resolve => {
          ready = () => resolve(css)
        }),
    )
    trackComponent(mount(BackgroundDom, { target, context }))
    flushSync()
    const image = mountChat({ message: '<div data-inlay-viewer-id="test"><img width="1200"></div>' }, context)
    const text = mountChat({ message: 'Ready text' }, context)
    await waitForText(text.target, 'Ready text')
    expect(image.target.querySelector('[data-inlay-viewer-id]')).toBeNull()
    ready()
    await expect.poll(() => image.target.querySelector('[data-inlay-viewer-id] img')).toBeTruthy()
    expect(target.querySelector('style')?.textContent).toContain('240px')
  })

  it.each(['local', 'remote'])('restores a cached translation after %s swipe deletion', async source => {
    useLlmTranslator({ autoTranslate: true, autoTranslateCachedOnly: true })
    const messages: Message[] = [
      {
        role: 'char',
        data: 'Third swipe',
        chatId: 'message-0',
        swipes: ['First swipe', 'Second swipe', 'Third swipe'],
        swipeId: 2,
      },
    ]
    setMessages(messages)
    useTranslationCache([['Second swipe', 'Translated second swipe']])
    const { target } = mountChats(messages, {
      loadPages: 1,
      onDeleteSwipe: () => {
        const character = DBState.db.characters[0]
        deleteSwipeWithUndo(character, character.chats[0], messages[0])
        invalidateChatMessageRender(0)
      },
    })
    await waitForText(target, 'Third swipe')
    if (source === 'local') {
      alertMocks.alertConfirmMulti.mockResolvedValue(0)
      target.querySelector<HTMLButtonElement>('.button-icon-remove')!.click()
    } else {
      messages[0].swipes!.pop()
      messages[0].swipeId = 1
      messages[0].data = 'Second swipe'
      invalidateChatMessageRender(0)
    }
    await waitForText(target, 'Translated second swipe')
    expect(messages[0].data).toBe('Second swipe')
  })

  it('does not translate an uncached swipe selected by remote canonical sync', async () => {
    useLlmTranslator()
    const messages: Message[] = [
      {
        role: 'char',
        data: 'Second swipe',
        chatId: 'message-0',
        swipes: ['First swipe', 'Second swipe', 'Third swipe'],
        swipeId: 1,
      },
    ]
    setMessages(messages)
    useTranslationCache([['Second swipe', 'Translated second swipe']])
    const { target } = mountChats(messages, {
      loadPages: 1,
    })
    await waitForText(target, 'Second swipe')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')?.click()
    await expect.poll(() => target.textContent).toContain('Translated second swipe')
    translatorMocks.translateHTML.mockClear()
    messages[0].swipeId = 2
    messages[0].data = 'Third swipe'
    invalidateChatMessageRender(0)
    await expect.poll(() => target.textContent).toContain('Third swipe')
    expect(translatorMocks.translateHTML.mock.calls.some(([source]) => source === 'Third swipe')).toBe(false)
  })

  it('submits grouped fields and the submitter to Lua and commits the original chat after switching', async () => {
    const html =
      '<form risu-form="settings"><input name="choice" value="first"><input name="choice" value="second"><input name="__proto__" value="safe"><button name="intent" value="save">Save</button></form>'
    const character = DBState.db.characters[0]
    const origin = character.chats[0]
    origin.id = 'origin'
    origin.message[0].data = html
    const other = { ...origin, id: 'other', message: [{ role: 'user', data: 'Other', chatId: 'other-message' }] }
    character.chats.push(other as never)
    setChatPage(character, 0)
    let complete!: (result: { chat: typeof origin }) => void
    interactionMocks.runLuaInteractionTrigger.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          complete = resolve
        }),
    )
    const { target } = mountChat({ message: html, totalLength: 1 })
    await expect.poll(() => target.querySelector('form')).not.toBeNull()
    const form = target.querySelector('form')!
    const event = new SubmitEvent('submit', {
      bubbles: true,
      cancelable: true,
      submitter: form.querySelector('button'),
    })
    form.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    await expect.poll(() => complete).toBeTypeOf('function')
    const args = interactionMocks.runLuaInteractionTrigger.mock.calls[0]
    expect(args[2]).toBe('settings')
    expect(args[4].data).toEqual({ choice: ['first', 'second'], ['__proto__']: 'safe', intent: 'save' })
    setChatPage(character, 1)
    complete({ chat: { ...origin, scriptstate: { $submitted: 'yes' } } })
    await expect.poll(() => character.chats[0].scriptstate?.$submitted).toBe('yes')
    expect(character.chats[1].scriptstate).toBeUndefined()
  })

  it.each([false, true])(
    'updates internal Lua button output without retranslation or a redundant save (already saved: %s)',
    async chatSaved => {
      const buttonMessage = '<button risu-btn="change-view">Change</button>'
      useLlmTranslator()
      const character = DBState.db.characters[0]
      const chat = character.chats[0]
      chat.message[0].data = buttonMessage
      parserMocks.prepareMarkdownSource.mockImplementation(async (value: string) =>
        chat.scriptstate?.$view === 'updated' ? '<p>Lua updated output</p>' : value,
      )
      translatorMocks.translateHTML.mockImplementation(async (value: string) => `${value}<p>Translated view</p>`)
      interactionMocks.runLuaInteractionTrigger.mockImplementation(async () => {
        invalidateDisplay()
        await Promise.resolve()
        chat.scriptstate = { $view: 'updated' }
        return { chat, chatSaved }
      })
      const { target } = mountChat({
        message: buttonMessage,
        renderCacheKey: 'room:lua-message',
      })
      await waitForText(target, 'Change')
      target.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
      await waitForText(target, 'Translated view')
      translatorMocks.translateHTML.mockClear()
      target.querySelector<HTMLButtonElement>('[risu-btn="change-view"]')!.click()
      await waitForText(target, 'Lua updated output')
      expect(target.textContent).not.toContain('Translated view')
      expect(chat.scriptstate?.$view).toBe('updated')
      expect(translatorMocks.translateHTML).not.toHaveBeenCalled()
      if (chatSaved) {
        expect(requestImmediateSave).not.toHaveBeenCalled()
      } else {
        await expect.poll(() => requestImmediateSave).toHaveBeenCalled()
      }
    },
  )

  it('keeps the translation link when a Lua button only removes a translate="no" element', async () => {
    const before = '<p>Hello</p><div translate="no"><button risu-btn="delete-slot">Delete</button></div>'
    const after = '<p>Hello</p>'
    useLlmTranslator()
    const character = DBState.db.characters[0]
    const chat = character.chats[0]
    chat.message[0].data = before
    const cache = useTranslationCache()
    translatorMocks.translateHTML.mockImplementation(async (value: string) => {
      const translated = cache.get(value) ?? value.replace('Hello', 'Hallo')
      cache.set(value, translated)
      return translated
    })
    let liveMessage = $state.raw(before)
    const { target } = mountChat({
      get message() {
        return liveMessage
      },
    })
    interactionMocks.runLuaInteractionTrigger.mockImplementationOnce(async () => {
      chat.message[0].data = after
      liveMessage = after
      await tick()
      return { chat, chatSaved: true }
    })
    await waitForText(target, 'Hello')
    target.querySelector<HTMLButtonElement>('.button-icon-translate')!.click()
    await waitForText(target, 'Hallo')
    target.querySelector<HTMLButtonElement>('[risu-btn="delete-slot"]')!.click()
    await waitForText(target, 'Hallo', 'Delete')
    expect(cache.get('<p>Hello</p>')).toContain('Hallo')
  })

  it('loads older history while preserving an open editor', async () => {
    const messages: Message[] = Array.from({ length: 60 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'char',
      data: `Message ${index}`,
      chatId: `message-${index}`,
    }))
    setMessages(messages)
    const { target, update } = mountChats(messages)
    await waitForText(target, 'Message 59')
    expect(target.querySelector('[data-chat-index]')?.getAttribute('data-chat-index')).toBe('30')
    expect(target.querySelector('[data-chat-index="0"]')).toBeNull()
    const editedMessage = target.querySelector<HTMLElement>('[data-chat-index="58"]')!
    editedMessage.querySelector<HTMLButtonElement>('.button-icon-edit')!.click()
    await tick()
    const editor = editedMessage.querySelector<HTMLTextAreaElement>('.message-edit-area')!
    await setEditorText(editor, 'Unsaved history draft')
    update({ loadPages: 60 })
    await waitForText(target, 'Message 0')
    const rendered = target.querySelectorAll<HTMLElement>('[data-chat-index]')
    expect(rendered[0].dataset.chatIndex).toBe('0')
    expect(rendered[rendered.length - 1].dataset.chatIndex).toBe('59')
    expect(target.querySelector('[data-chat-index="58"] .message-edit-area')).toBe(editor)
    expect(editor.value).toBe('Unsaved history draft')
  })

  it('keeps streaming content mounted and renders finalized output', async () => {
    DBState.db.useStreaming = true
    parserMocks.renderPreparedMarkdown.mockImplementation(async (source: string) =>
      source.trimStart().startsWith('<') ? source : `<p>${source.trim()}</p>`,
    )
    const completedBlocks = 'Stable paragraph.\n\n' + '<div><img src="asset.png" alt="Streaming asset"></div>\n\n'
    const initialMessage: Message = {
      role: 'char',
      data: `${completedBlocks}Tail`,
      chatId: 'stream-1',
    }
    setMessages([initialMessage])
    const { target, update } = mountChats([initialMessage], {
      roomIsStreaming: true,
      roomIsResponding: true,
    })
    await waitForText(target, 'Tail')
    const paragraph = target.querySelector('p')
    const image = target.querySelector('img[alt="Streaming asset"]')
    expect(paragraph?.textContent).toBe('Stable paragraph.')
    expect(image).not.toBeNull()
    const growingMessage = { ...initialMessage, data: `${completedBlocks}Finished tail` }
    update({ messages: [growingMessage] })
    await waitForText(target, 'Finished tail')
    expect(target.querySelector('p')).toBe(paragraph)
    expect(target.querySelector('img[alt="Streaming asset"]')).toBe(image)
    update({ messages: [{ ...growingMessage, data: 'Preface.\n\n' + growingMessage.data }] })
    await waitForText(target, 'Preface.')
    expect(target.querySelector('img[alt="Streaming asset"]')).toBe(image)
    let finish!: () => void
    parserMocks.renderPreparedMarkdown.mockImplementationOnce(
      source =>
        new Promise<string>(resolve => {
          finish = () => resolve(`<section>Final parsed output: ${source}</section>`)
        }),
    )
    update({ roomIsStreaming: false, roomIsResponding: false })
    await expect.poll(() => finish).toBeTypeOf('function')
    expect(paragraph!.isConnected).toBe(true)
    expect(target.textContent).toContain('Finished tail')
    finish()
    await waitForText(target, 'Final parsed output:')
    expect(target.textContent).toContain('Stable paragraph.')
    expect(target.textContent).toContain('Finished tail')
    expect(target.querySelector('img[alt="Streaming asset"]')).not.toBeNull()
  })

  it('shows the editoutput preview while streaming and drops one that resolves after completion', async () => {
    DBState.db.useStreaming = true
    const previews: Array<(value: string) => void> = []
    scriptMocks.previewOutputScripts.mockImplementation(
      () =>
        new Promise<string>(resolve => {
          previews.push(resolve)
        }),
    )
    const streaming: Message = { role: 'char', data: 'raw <secret>', chatId: 'stream-1' }
    setMessages([streaming])
    const { target, update } = mountChats([streaming], {
      roomIsStreaming: true,
      roomIsResponding: true,
    })
    await expect.poll(() => previews).toHaveLength(1)
    previews[0]('previewed')
    await waitForText(target, 'previewed', 'secret')
    update({ messages: [{ ...streaming, data: 'raw <secret> more' }] })
    await expect.poll(() => previews).toHaveLength(2)
    update({
      messages: [{ ...streaming, data: 'canonical' }],
      roomIsStreaming: false,
      roomIsResponding: false,
    })
    await waitForText(target, 'canonical')
    previews[1]('stale preview')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(target.textContent).not.toContain('stale preview')
  })
})
