// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'

import PromptBind from './PromptBind.svelte'
import PersonaBind from './PersonaBind.svelte'
import { DBState } from 'src/ts/stores.svelte'
import { changeToPreset } from 'src/ts/storage/database.svelte'

vi.mock('src/ts/stores.svelte', () => {
  return {
    DBState: { db: {} },
    overlayState: {
      presetListOpen: false,
      personaListOpen: false,
      presetSelectCallback: null,
      personaSelectCallback: null,
    },
  }
})
vi.mock('src/ts/storage/database.svelte', () => ({
  changeToPreset: vi.fn(),
  getCurrentChat: () => DBState.db.characters[0].chats[0],
}))
vi.mock('src/ts/chatBindings', () => ({
  bindPromptPresetToCurrentChat: vi.fn(),
  bindPersonaToCurrentChat: vi.fn(),
}))
vi.mock('src/ts/parser/htmlSanitize', () => ({ parseMarkdownSafe: (text: string) => text }))

afterEach(async () => {
  await cleanupMounted()
  vi.clearAllMocks()
})

async function renderPickers() {
  const prompt = createTarget()
  const persona = createTarget()
  mountTest(PromptBind, { target: prompt })
  mountTest(PersonaBind, { target: persona })
  await tick()
  return { prompt, persona }
}

describe('sidebar binding buttons', () => {
  it.each([false, true])('applies saved bindings only when shown=%s', async shown => {
    Object.assign(DBState.db, {
      showPresetInSidebar: shown,
      showPersonaInSidebar: shown,
      characters: [
        {
          chats: [
            {
              bindedBotPreset: 'bound-prompt',
              bindedPersona: 'bound-persona',
            },
          ],
        },
      ],
      botPresets: [
        { id: 'global-prompt', name: 'Global Prompt' },
        { id: 'bound-prompt', name: 'Bound Prompt' },
      ],
      activePromptPresetId: 'global-prompt',
      personas: [
        { id: 'global-persona', name: 'Global Persona' },
        { id: 'bound-persona', name: 'Bound Persona' },
      ],
      selectedPersona: 0,
    })
    const { prompt, persona } = await renderPickers()
    expect(prompt.textContent).toContain(shown ? 'Bound Prompt' : 'Global Prompt')
    expect(persona.textContent).toContain(shown ? 'Bound Persona' : 'Global Persona')
    if (shown) expect(changeToPreset).toHaveBeenCalledWith('bound-prompt')
    else expect(changeToPreset).not.toHaveBeenCalled()
    expect(DBState.db.characters[0].chats[0]).toMatchObject({
      bindedBotPreset: 'bound-prompt',
      bindedPersona: 'bound-persona',
    })
  })
})
