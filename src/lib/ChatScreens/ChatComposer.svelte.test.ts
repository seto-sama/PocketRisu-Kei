// @vitest-environment happy-dom
import { mount, tick, unmount } from 'svelte'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { character, Chat } from 'src/ts/storage/database.svelte'
import { language } from 'src/lang'
import { overlayState } from 'src/ts/stores.svelte'
import { postChatFile } from 'src/ts/process/files/multisend'
import ChatComposer from './ChatComposer.svelte'

vi.mock('src/ts/stores.svelte', () => ({
  DBState: { db: { assistantEnabled: true, sendKeyPC: 'ctrl-enter', sendKeyMobile: 'ctrl-enter' } },
  additionalChatMenu: [],
  overlayState: { assistantOpen: false },
}))
vi.mock('src/ts/alert.svelte', () => ({ notifyError: vi.fn() }))
vi.mock('src/ts/process/index.svelte', () => ({ chatProcessState: {} }))
vi.mock('src/ts/process/tts', () => ({ stopTTS: vi.fn() }))
vi.mock('src/ts/process/files/multisend', () => ({ postChatFile: vi.fn() }))
vi.mock('src/ts/process/files/inlays', () => ({ getInlayAsset: async () => ({ type: 'image', data: '' }) }))
vi.mock('src/ts/clipboard/keiClipboard.svelte', () => ({ keiClipboardEnabled: () => false }))

function mountComposer() {
  const target = document.createElement('div')
  const props = $state({
    currentCharacter: {} as character,
    currentChatSlot: { id: 'first', message: [] } as Chat,
    currentChatReady: true,
    activePersonaName: 'Sender',
    imageGenerationOpen: false,
    translationOpen: false,
    fixedComposerLeft: 0,
    fixedComposerWidth: 0,
    composerHeight: 0,
    currentRoomHasMainGeneration: false,
    workflowCancelInFlight: false,
    messageInput: '',
    fileInput: [] as string[],
    openChatList: false,
    openModuleList: false,
    send: vi.fn(),
    reroll: vi.fn(),
    abortChat: vi.fn(),
    persistDraftNow: vi.fn(),
  })
  const component = mount(ChatComposer, { target, props })
  onTestFinished(() => unmount(component))
  return { props, target, input: target.querySelector('textarea')! }
}

it('toggles the assistant from the chat menu', async () => {
  const { target } = mountComposer()
  document.body.appendChild(target)
  onTestFinished(() => target.remove())
  const menu = target.querySelector<HTMLButtonElement>(`button[aria-label="${language.menu}"]`)!
  for (const open of [true, false]) {
    menu.click()
    await tick()
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    items.find(item => item.textContent.trim() === language.assistant.title).click()
    await tick()
    expect(overlayState.assistantOpen).toBe(open)
  }
})

it('keeps Enter available for composition and sends only on the selected shortcut', () => {
  const { props, input } = mountComposer()
  input.value = 'Draft'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  const enter = (options: KeyboardEventInit) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        cancelable: true,
        bubbles: true,
        ...options,
      }),
    )
  expect(enter({})).toBe(true)
  expect(enter({ ctrlKey: true, isComposing: true })).toBe(true)
  expect(enter({ ctrlKey: true })).toBe(false)
  expect(props.messageInput).toBe('Draft')
  expect(props.send).toHaveBeenCalledOnce()
})

it('attaches pasted images only to the room where the paste began', async () => {
  const { props, input } = mountComposer()
  const clipboardData = new DataTransfer()
  clipboardData.items.add(new File(['test'], 'example.png', { type: 'image/png' }))
  const paste = () =>
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true, bubbles: true }))
  let finish!: () => void
  vi.mocked(postChatFile)
    .mockImplementationOnce(async () => {
      await new Promise<void>(resolve => {
        finish = resolve
      })
      return [{ type: 'asset', data: 'delayed-image' }]
    })
    .mockResolvedValueOnce([{ type: 'asset', data: 'current-image' }])
  paste()
  await expect.poll(() => finish).toBeTypeOf('function')
  props.currentChatSlot = { id: 'second', message: [] } as Chat
  finish()
  paste()
  await expect.poll(() => props.fileInput).toEqual(['current-image'])
})
