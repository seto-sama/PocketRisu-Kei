// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'

import PromptBind from './PromptBind.svelte'
import PersonaBind from './PersonaBind.svelte'
import { DBState, overlayState } from 'src/ts/stores.svelte'
import { bindPromptPresetToCurrentChat, bindPersonaToCurrentChat } from 'src/ts/chatBindings'
import { changeToPreset } from 'src/ts/storage/database.svelte'

vi.mock('src/ts/stores.svelte', () => {
    return {
        DBState: { db: {} },
        selIdState: { selId: 0 },
        overlayState: {
            presetListOpen: false,
            personaListOpen: false,
            presetSelectCallback: null,
            personaSelectCallback: null,
        },
    }
})
vi.mock('src/ts/storage/database.svelte', () => ({ changeToPreset: vi.fn() }))
vi.mock('src/ts/chatBindings', () => ({
    bindPromptPresetToCurrentChat: vi.fn(),
    bindPersonaToCurrentChat: vi.fn(),
}))
vi.mock('src/ts/parser/htmlSanitize', () => ({ parseMarkdownSafe: (text: string) => text }))

const mounted: ReturnType<typeof mount>[] = []
afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.innerHTML = ''
    vi.clearAllMocks()
})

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
        const prompt = document.createElement('div')
        const persona = document.createElement('div')
        document.body.append(prompt, persona)
        mounted.push(mount(PromptBind, { target: prompt }), mount(PersonaBind, { target: persona }))
        await tick()

        expect(prompt.textContent).toContain(shown ? 'Bound Prompt' : 'Global Prompt')
        expect(persona.textContent).toContain(shown ? 'Bound Persona' : 'Global Persona')
        if (shown) expect(changeToPreset).toHaveBeenCalledWith('bound-prompt')
        else expect(changeToPreset).not.toHaveBeenCalled()
        expect(DBState.db.characters[0].chats[0]).toMatchObject({
            bindedBotPreset: 'bound-prompt',
            bindedPersona: 'bound-persona',
        })
    })

    it.each([false, true])('opens both folder pickers directly when bound=%s', async bound => {
        Object.assign(DBState.db, {
            showPresetInSidebar: true,
            showPersonaInSidebar: true,
            characters: [
                {
                    chats: [
                        {
                            bindedBotPreset: bound ? 'prompt-id' : '',
                            bindedPersona: bound ? 'persona-id' : '',
                        },
                    ],
                },
            ],
            botPresets: [{ id: 'prompt-id', name: 'Prompt' }],
            activePromptPresetId: 'prompt-id',
            personas: [{ id: 'persona-id', name: 'Persona' }],
            selectedPersona: 0,
        })
        overlayState.presetListOpen = false
        overlayState.personaListOpen = false
        overlayState.presetSelectCallback = null
        overlayState.personaSelectCallback = null

        const prompt = document.createElement('div')
        const persona = document.createElement('div')
        document.body.append(prompt, persona)
        mounted.push(mount(PromptBind, { target: prompt }), mount(PersonaBind, { target: persona }))
        await tick()
        prompt.querySelector('button')!.click()
        persona.querySelector('button')!.click()

        expect(overlayState.presetListOpen).toBe(true)
        expect(overlayState.personaListOpen).toBe(true)
        expect(overlayState.presetSelectCallback).toBe(bindPromptPresetToCurrentChat)
        expect(overlayState.personaSelectCallback).toBe(bindPersonaToCurrentChat)
        expect(bindPromptPresetToCurrentChat).not.toHaveBeenCalled()
        expect(bindPersonaToCurrentChat).not.toHaveBeenCalled()
    })
})
