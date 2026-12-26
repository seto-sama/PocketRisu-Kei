// @vitest-environment happy-dom
import { mount, tick, unmount } from 'svelte'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Chat, Database } from 'src/ts/storage/database.svelte'
import { language } from 'src/lang'
import { paletteGroups } from 'src/ts/commandPalette'
import { applyDatabaseDefaults } from 'src/ts/storage/databaseDefaults'
import { DBState, overlayState, selectCharacter } from 'src/ts/stores.svelte'
import { postChatFile } from 'src/ts/process/files/multisend'
import ChatComposer from './ChatComposer.svelte'

vi.mock('src/ts/process/files/multisend', () => ({ postChatFile: vi.fn() }))
vi.mock(import('src/ts/process/files/inlays'), async importOriginal => ({
  ...(await importOriginal()),
  getInlayAsset: async name => ({ type: 'image' as const, name, ext: 'png', data: '' }),
}))

function mountComposer() {
  const target = document.createElement('div')
  const db = {
    sendKeyPC: 'ctrl-enter',
    sendKeyMobile: 'ctrl-enter',
    characters: [
      { chaId: 'a', type: 'character', name: 'Alpha', chats: [{ id: 'first', name: 'First', message: [] }] },
    ],
  } as unknown as Database
  applyDatabaseDefaults(db)
  DBState.db = db
  selectCharacter(0)
  const props = $state({
    currentCharacter: DBState.db.characters[0],
    currentChatSlot: DBState.db.characters[0].chats[0],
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

it('edits which chat menu items are shown from a right-click', async () => {
  const { target } = mountComposer()
  document.body.appendChild(target)
  onTestFinished(() => target.remove())
  const menu = target.querySelector<HTMLButtonElement>(`button[aria-label="${language.menu}"]`)!
  const items = (role: string) => [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)]
  const find = (role: string, label: string) => items(role).find(item => item.textContent.trim() === label)
  menu.click()
  await tick()
  expect(find('menuitem', language.translator)).toBeDefined()
  expect(find('menuitem', language.reroll)).toBeUndefined()

  const rightClick = (element: Element) =>
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  rightClick(menu)
  await tick()
  expect(find('menuitemcheckbox', language.reroll)!.getAttribute('aria-checked')).toBe('false')
  find('menuitemcheckbox', language.reroll)!.click()
  find('menuitemcheckbox', language.translator)!.click()
  rightClick(find('menuitemcheckbox', language.module.plural)!)
  find('menuitemcheckbox', language.module.plural)!.dispatchEvent(
    new PointerEvent('pointerup', { button: 2, bubbles: true, cancelable: true }),
  )
  await tick()
  expect(find('menuitemcheckbox', language.module.plural)!.getAttribute('aria-checked')).toBe('true')
  rightClick(menu)
  await tick()
  expect(menu.getAttribute('aria-expanded')).toBe('false')

  menu.click()
  await tick()
  expect(items('menuitemcheckbox')).toEqual([])
  expect(find('menuitem', language.reroll)).toBeDefined()
  expect(find('menuitem', language.translator)).toBeUndefined()
})

it('opens the composer tools from palette search and hides unavailable tools', async () => {
  const { props } = mountComposer()
  const shell = { chatCovered: false, openGrid: vi.fn(), openDrive: vi.fn(), onNavigate: vi.fn() }
  const command = (label: string) =>
    paletteGroups(label, 'all', DBState.db, shell)
      .find(group => group.id === 'command')
      ?.entries.find(entry => entry.label === label)
  await tick()
  command(language.imageGeneration)!.run!()
  command(language.module.plural)!.run!()
  command(language.translator)!.run!()
  command(language.chatList)!.run!()
  expect(overlayState).toMatchObject({ moduleListOpen: true, chatListOpen: true })
  overlayState.chatListOpen = false
  overlayState.moduleListOpen = false
  expect(props).toMatchObject({ imageGenerationOpen: true, translationOpen: true })
  vi.mocked(postChatFile).mockResolvedValueOnce([{ type: 'asset', data: 'new-image' }])
  await command(language.postFile)!.run!()
  expect(props.fileInput).toEqual(['new-image'])
  expect(command(language.onboarding)).toBeUndefined()
  shell.chatCovered = true
  expect(command(language.imageGeneration)).toBeUndefined()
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

it('routes dropped media to attachments and leaves other drops for import', async () => {
  const { props, input, target } = mountComposer()
  const parent = document.createElement('div')
  parent.append(target)
  const imports: string[] = []
  parent.ondrop = event => imports.push(event.dataTransfer.files[0].name)
  function drop(name: string) {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['test'], name))
    return input.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }))
  }
  vi.mocked(postChatFile).mockResolvedValueOnce([{ type: 'asset', data: 'audio' }])
  expect(drop('card.json')).toBe(true)
  expect(drop('track.MP3')).toBe(false)
  await expect.poll(() => props.fileInput).toEqual(['audio'])
  expect(imports).toEqual(['card.json'])
})
