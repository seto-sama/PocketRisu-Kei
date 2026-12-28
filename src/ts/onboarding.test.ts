import { afterEach, expect, it, vi } from 'vitest'
import { applyOnboardingAnswers, normalizeOnboarding, readFormAnswers } from './onboarding'
import * as triggerOrigin from './process/triggerOrigin'
import { makeTestChat } from './storage/__testChat'
import type { character, Chat, Database } from './storage/database.svelte'
import { DBState, renderRevision } from './stores.svelte'

const target = { characterId: 'char', chatId: 'opened' }

function setupChat(overrides: Partial<Chat>) {
  const chat = makeTestChat({ id: target.chatId, ...overrides })
  DBState.db = { characters: [{ chaId: target.characterId, chats: [chat] }] } as Database
  return vi.spyOn(triggerOrigin, 'saveTriggerChat').mockResolvedValue(undefined)
}

afterEach(() => vi.restoreAllMocks())

it('skips saving and rendering unchanged answers but still completes', async () => {
  const save = setupChat({ scriptstate: { $kept: 'yes' } })
  const display = renderRevision.display
  await applyOnboardingAnswers(target, { kept: 'yes' }, false)
  expect(save).not.toHaveBeenCalled()
  await expect(applyOnboardingAnswers(target, { kept: 'yes', '': 'ignored' })).resolves.toBe(true)
  expect(DBState.db.characters[0].chats[0].onboardingDone).toBe(true)
  expect(save).toHaveBeenCalledExactlyOnceWith(target)
  expect(renderRevision.display).toBe(display)
})

it('does not write to a deleted or unloaded chat', async () => {
  const save = setupChat({ _placeholder: true })
  await expect(applyOnboardingAnswers(target, {})).resolves.toBe(false)
  await expect(applyOnboardingAnswers({ ...target, chatId: 'deleted' }, {})).resolves.toBe(false)
  expect(save).not.toHaveBeenCalled()
})

it('preserves full-screen HTML and its floating button', () => {
  const options = { mode: 'html', fullCustomHTML: true, floatingButton: true, floatingButtonHTML: '<b>Open</b>' }
  expect(normalizeOnboarding(options)).toMatchObject(options)
})

it('prefills answers from chat and default variables', () => {
  DBState.db = { templateDefaultVariables: '' } as Database
  const char = { defaultVariables: 'route=default' } as character
  const { questions } = normalizeOnboarding({ questions: [{ id: 'q', varName: 'route' }] })!
  expect(readFormAnswers(char, makeTestChat(), questions)).toEqual({ route: 'default' })
  expect(readFormAnswers(char, makeTestChat({ scriptstate: { $route: 'b' } }), questions)).toEqual({ route: 'b' })
})
