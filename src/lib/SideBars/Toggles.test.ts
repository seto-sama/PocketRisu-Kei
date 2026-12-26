// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import Toggles from './Toggles.svelte'
import { DBState, overlayState, selectCharacter } from 'src/ts/stores.svelte'
import { language } from 'src/lang'
import { getGlobalChatVar } from 'src/ts/parser/chatVar.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({ downloadFile: () => {}, saveAsset: async () => '' }))
vi.mock('src/ts/storage/client', () => ({ forageStorage: {} }))
vi.mock('src/ts/alert.svelte', () => ({
  alertConfirm: async () => true,
  notifySuccess: () => {},
  alertError: () => {},
}))

beforeEach(() => {
  selectCharacter(0)
  DBState.db = {
    characters: [
      {
        chats: [
          {
            message: [],
          },
        ],
      },
    ],
    globalChatVariables: {},
    customPromptTemplateToggle: 'flag=Flag\nchoice=Choice=select=First,Second',
    promptTemplate: [],
    modules: [],
    enabledModules: [],
  } as typeof DBState.db
  overlayState.togglePresetsOpen = false
})

afterEach(cleanupMounted)

async function renderToggles() {
  const target = createTarget()
  mountTest(Toggles, { target })
  await tick()
  return target
}

describe('toggle pin controls', () => {
  it('pins defaults, tracks saved changes and captures newly defined toggles', async () => {
    const target = await renderToggles()
    expect(getGlobalChatVar('toggle_choice')).toBe('0')
    const pin = [...target.querySelectorAll('button')].find(
      button => button.textContent?.trim() === language.togglePinLabel,
    )!
    pin.click()
    await tick()
    const save = [...target.querySelectorAll('button')].find(button => button.textContent?.trim() === language.save)!
    expect(save.disabled).toBe(true)
    const control = target.querySelector<HTMLButtonElement>('[role="switch"]')!
    control.click()
    await tick()
    expect(getGlobalChatVar('toggle_flag')).toBe('1')
    expect(save.disabled).toBe(false)
    expect(save.textContent?.trim()).toBe('1')
    control.click()
    await tick()
    expect(getGlobalChatVar('toggle_flag')).toBe('0')
    expect(save.disabled).toBe(true)
    DBState.db.globalChatVariables.toggle_unrelated = '1'
    await tick()
    expect(save.disabled).toBe(true)
    DBState.db.characters[0].customModuleToggle = 'newflag=New flag'
    await tick()
    expect(save.disabled).toBe(false)
    const newControl = [...target.querySelectorAll<HTMLButtonElement>('[role="switch"]')].at(-1)!
    newControl.click()
    await tick()
    save.click()
    await tick()
    expect(DBState.db.characters[0].chats[0].savedToggleValues).toHaveProperty('toggle_newflag', '1')
    expect(save.disabled).toBe(true)
  })
})
