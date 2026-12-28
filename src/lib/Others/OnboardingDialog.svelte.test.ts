// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushSync, tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import { normalizeOnboarding } from 'src/ts/onboarding'
import * as sanitizer from 'src/ts/parser/htmlSanitize'
import { makeTestChat } from 'src/ts/storage/__testChat'
import type { CharacterOnboarding, Chat, Database } from 'src/ts/storage/database.svelte'
import { discardAllChatWorkingCopies } from 'src/ts/storage/chatWorkingCopy'
import { DBState, renderRevision, selectCharacter } from 'src/ts/stores.svelte'
import OnboardingDialog from './OnboardingDialog.svelte'

const save = vi.hoisted(() => vi.fn())
vi.mock(import('src/ts/storage/databaseSave.svelte'), async importOriginal => ({
  ...(await importOriginal()),
  requestImmediateSave: save,
}))
vi.mock(import('src/ts/storage/assets'), async importOriginal => ({
  ...(await importOriginal()),
  getFileSrc: async (path: string) => `/resolved/${path}`,
}))
vi.mock('src/ts/alert.svelte', () => ({ alertError: vi.fn() }))

afterEach(() => {
  discardAllChatWorkingCopies()
  save.mockClear()
  vi.restoreAllMocks()
  return cleanupMounted()
})

function button(label: string) {
  return Array.from(document.body.querySelectorAll('button')).find(el => el.textContent?.trim() === label)!
}

const fire = (el: Element, event: string) => el.dispatchEvent(new Event(event, { bubbles: true }))

function type(input: HTMLInputElement, value: string) {
  input.value = value
  fire(input, 'input')
}

const choice = (name: string, value: string) =>
  `<button risu-change-var-name="${name}" risu-change-var-value="${value}"><span>${name}-${value}</span></button>`
const paragraph = () => document.querySelector('.chattext p')?.textContent

function setup(onboarding: Partial<CharacterOnboarding>, scriptstate?: Chat['scriptstate']) {
  DBState.db = {
    characters: [
      {
        chaId: 'char',
        name: 'Char',
        chats: [makeTestChat({ id: 'opened', scriptstate }), makeTestChat({ id: 'other' })],
        onboarding: normalizeOnboarding({ enabled: true, mode: 'html', ...onboarding }),
      },
    ],
    templateDefaultVariables: '',
    globalChatVariables: {},
    modules: [],
    enabledModules: [],
  } as Database
  selectCharacter(0)
  const [character] = DBState.db.characters
  const props = $state({ open: true, character, chat: character.chats[0] })
  mountTest(OnboardingDialog, { target: document.body, props })
  return props
}

it('requires answers before writing them to the chat it was opened for', async () => {
  const props = setup({
    mode: 'form',
    questions: [
      {
        id: 'q',
        title: 'Route',
        type: 'single',
        varName: 'route',
        required: true,
        options: [{ label: 'A', value: 'a' }],
      },
    ],
  })
  await tick()
  button('Done').click()
  await tick()
  const { chats } = props.character
  expect(props.open).toBe(true)
  expect(chats[0].onboardingDone).toBeFalsy()
  props.chat = chats[1]
  flushSync()
  ;(document.body.querySelector('[role="radio"]') as HTMLElement).click()
  await tick()
  button('Done').click()
  await expect.poll(() => props.open).toBe(false)
  expect(chats[0]).toMatchObject({ onboardingDone: true, scriptstate: { $route: 'a' } })
  expect(chats[1].onboardingDone).toBeFalsy()
})

it('saves HTML choices immediately and marks completion separately', async () => {
  const props = setup(
    {
      html: `${choice('route', 'a')}${choice('route', 'b')}
        <input risu-change-var-name="name">${choice('name', 'Updated')}`,
    },
    { $route: 'a', $name: 'Original' },
  )
  await expect.poll(() => button('route-a').classList.contains('x-risu-selected')).toBe(true)
  const input = document.body.querySelector('input')!
  expect(input.value).toBe('Original')
  const { chats } = props.character
  button('route-b').querySelector('span')!.click()
  expect(chats[0].scriptstate.$route).toBe('b')
  expect(button('route-a').classList.contains('x-risu-selected')).toBe(false)
  expect(button('route-b').classList.contains('x-risu-selected')).toBe(true)
  type(input, 'Updated')
  expect(button('name-Updated').classList.contains('x-risu-selected')).toBe(true)
  expect(chats[0].onboardingDone).toBeFalsy()
  button('Done').click()
  await expect.poll(() => props.open).toBe(false)
  expect(chats[0]).toMatchObject({ onboardingDone: true, scriptstate: { $route: 'b', $name: 'Updated' } })

  props.chat = chats[1]
  props.open = true
  await expect.poll(() => document.querySelector('input')?.value).toBe('')
  expect(button('route-b').classList.contains('x-risu-selected')).toBe(false)
})

it('toggles multiple values in full-screen HTML and closes without completing', async () => {
  const props = setup(
    {
      fullCustomHTML: true,
      html: '<button risu-change-var-name="items" risu-change-var-mode="toggle" risu-change-var-value="x">Toggle</button><button risu-onboarding-action="close">Exit</button>',
    },
    { $items: '["y"]' },
  )
  await expect.poll(() => button('Exit')).toBeTruthy()
  expect(button('Done')).toBeUndefined()
  button('Toggle').click()
  button('Exit').click()
  await tick()
  expect(props.open).toBe(false)
  expect(JSON.parse(String(props.chat.scriptstate.$items))).toEqual(['y', 'x'])
  expect(props.chat.onboardingDone).toBeFalsy()
})

it('saves edits once on change, a choice click or close', async () => {
  const props = setup({
    html: `<input risu-change-var-name="name" value="Default">${choice('route', 'a')}<p>{{getvar::name}}</p>`,
  })
  const input = () => document.querySelector('input')!
  await expect.poll(() => input()?.value).toBe('Default')
  const display = renderRevision.display
  type(input(), 'A')
  type(input(), 'AB')
  expect(save).not.toHaveBeenCalled()
  fire(input(), 'change')
  await expect.poll(paragraph).toBe('AB')
  expect(save).toHaveBeenCalledOnce()
  expect(renderRevision.display).toBe(display + 1)

  // A press blurs the field before the click reaches the choice.
  type(input(), '')
  const pressed = button('route-a')
  fire(pressed, 'pointerdown')
  fire(input(), 'change')
  await new Promise(resolve => setTimeout(resolve, 0))
  fire(pressed, 'pointerup')
  pressed.click()
  await expect.poll(paragraph).toBe('')
  expect(props.chat.scriptstate).toEqual({ $name: '', $route: 'a' })
  expect(input().value).toBe('')
  expect(save).toHaveBeenCalledTimes(2)

  type(input(), 'ABC')
  props.open = false
  await expect.poll(() => props.chat.scriptstate?.$name).toBe('ABC')
  expect(save).toHaveBeenCalledTimes(3)
})

it('sanitizes and replaces the HTML only when a variable it reads changes the result', async () => {
  setup({
    html: `${choice('other', 'x')}${choice('pointer', 'job')}${choice('job', 'knight')}
      <p>{{getvar::{{getvar::pointer}}}}</p>
      <style>.box { color: {{? $level >= 5}} }</style>`,
  })
  await expect.poll(() => button('other-x')).toBeTruthy()
  const original = button('other-x')
  const sanitize = vi.spyOn(sanitizer, 'sanitizeOnboardingHtml')
  original.click()
  await tick()
  button('job-knight').click()
  await tick()
  expect(sanitize).not.toHaveBeenCalled()
  expect(button('other-x')).toBe(original)

  button('pointer-job').click()
  await expect.poll(paragraph).toBe('knight')
  expect(sanitize).toHaveBeenCalledOnce()
  expect(button('job-knight').classList.contains('x-risu-selected')).toBe(true)
})

it('restores the selected radio before a refreshed page can show its default', async () => {
  const props = setup({
    html: `<input type="radio" name="size" value="s" risu-change-var-name="size" checked>
      <input type="radio" name="size" value="l" risu-change-var-name="size">
      ${choice('color', 'red')}<p>{{getvar::color}}</p>`,
  })
  await expect.poll(() => button('color-red')).toBeTruthy()
  const large = () => document.querySelector<HTMLInputElement>('input[value="l"]')!
  large().click()
  await expect.poll(() => props.chat.scriptstate?.$size).toBe('l')

  const proto = HTMLInputElement.prototype
  const set = Object.getOwnPropertyDescriptor(proto, 'checked')!.set!
  const visibleChanges: string[] = []
  vi.spyOn(proto, 'checked', 'set').mockImplementation(function (this: HTMLInputElement, checked) {
    if (this.isConnected && this.checked !== checked) visibleChanges.push(this.value)
    set.call(this, checked)
  })
  button('color-red').click()
  await expect.poll(paragraph).toBe('red')
  expect(large().checked).toBe(true)
  expect(visibleChanges).toEqual([])
})

it('keeps onboarding images visible when images are hidden', async () => {
  const props = setup({ html: '{{img::shared}}<i style="background:url(b.png)">x</i>' })
  DBState.db.hideAllImages = true
  props.character.additionalAssets = [['shared', 'shared.png', 'png']]
  await expect.poll(() => document.querySelector('.chattext img')?.getAttribute('src')).toBe('/resolved/shared.png')
  expect(document.querySelector('.chattext i')?.getAttribute('style')).toContain('b.png')
})
