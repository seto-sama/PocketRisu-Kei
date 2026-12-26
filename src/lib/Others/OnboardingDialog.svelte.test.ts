// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushSync, tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import { normalizeOnboarding } from 'src/ts/onboarding'
import { makeTestChat } from 'src/ts/storage/__testChat'
import type { Chat, Database } from 'src/ts/storage/database.svelte'
import { discardAllChatWorkingCopies } from 'src/ts/storage/chatWorkingCopy'
import { DBState } from 'src/ts/stores.svelte'
import OnboardingDialog from './OnboardingDialog.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({ requestImmediateSave: vi.fn() }))
vi.mock('src/ts/parser/parser', () => ({ parseOnboardingHTML: async (html: string) => html }))
vi.mock('src/ts/alert.svelte', () => ({ alertError: vi.fn() }))

afterEach(() => {
  discardAllChatWorkingCopies()
  return cleanupMounted()
})

function button(label: string) {
  return Array.from(document.body.querySelectorAll('button')).find(el => el.textContent?.trim() === label)!
}

function setup(onboarding: object, scriptstate?: Chat['scriptstate']) {
  DBState.db = {
    characters: [
      {
        chaId: 'char',
        name: 'Char',
        chats: [makeTestChat({ id: 'opened', scriptstate }), makeTestChat({ id: 'other' })],
        onboarding: normalizeOnboarding({ enabled: true, ...onboarding }),
      },
    ],
    templateDefaultVariables: '',
  } as Database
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
      mode: 'html',
      questions: [],
      html: `
            <button risu-change-var-name="route" risu-change-var-value="a">A</button>
            <button risu-change-var-name="route" risu-change-var-value="b"><span>B</span></button>
            <input risu-change-var-name="name">
            <button risu-change-var-name="name" risu-change-var-value="Updated">Updated name</button>
        `,
    },
    { $route: 'a', $name: 'Original' },
  )
  await expect.poll(() => button('A').classList.contains('x-risu-selected')).toBe(true)
  const input = document.body.querySelector('input')!
  expect(input.value).toBe('Original')
  const { chats } = props.character
  button('B').querySelector('span')!.click()
  expect(chats[0].scriptstate.$route).toBe('b')
  expect(button('A').classList.contains('x-risu-selected')).toBe(false)
  expect(button('B').classList.contains('x-risu-selected')).toBe(true)
  expect(input.value).toBe('Original')
  input.value = 'Updated'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  expect(button('Updated name').classList.contains('x-risu-selected')).toBe(true)
  expect(chats[0].scriptstate).toEqual({ $route: 'b', $name: 'Updated' })
  expect(chats[0].onboardingDone).toBeFalsy()
  button('Done').click()
  await expect.poll(() => props.open).toBe(false)
  expect(chats[0]).toMatchObject({ onboardingDone: true, scriptstate: { $route: 'b', $name: 'Updated' } })

  props.chat = chats[1]
  props.open = true
  await expect.poll(() => document.querySelector('input')?.value).toBe('')
  expect(button('B').classList.contains('x-risu-selected')).toBe(false)
})

it('toggles multiple values in full-screen HTML and closes without completing', async () => {
  const props = setup(
    {
      mode: 'html',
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
  const [chat] = props.character.chats
  expect(JSON.parse(String(chat.scriptstate.$items))).toEqual(['y', 'x'])
  expect(chat.onboardingDone).toBeFalsy()
})
