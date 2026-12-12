import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
    chat: null as Record<string, unknown> | null,
    database: {
        botPresets: [] as Array<{ id?: string }>,
        personas: [] as Array<{ id?: string }>,
    },
    notifySuccess: vi.fn(),
}))

vi.mock('./storage/database.svelte', () => ({
    getCurrentChat: () => state.chat,
    getDatabase: () => state.database,
}))
vi.mock('./alert.svelte', () => ({ notifySuccess: state.notifySuccess }))

import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat } from './chatBindings'

describe('current chat bindings', () => {
    beforeEach(() => {
        state.chat = {}
        state.database.botPresets = [{ id: 'prompt-id' }]
        state.database.personas = [{}]
        state.notifySuccess.mockClear()
    })

    it('binds prompt presets and personas to the current chat', () => {
        expect(bindPromptPresetToCurrentChat('prompt-id')).toBe(true)
        expect(bindPersonaToCurrentChat(0)).toBe(true)

        expect(state.chat).toMatchObject({
            bindedBotPreset: state.database.botPresets[0].id,
            bindedPersona: state.database.personas[0].id,
        })
    })

    it('clears only the selected binding when the picker selects none', () => {
        state.chat = { bindedBotPreset: 'prompt-id', bindedPersona: 'persona-id' }
        expect(bindPromptPresetToCurrentChat('')).toBe(true)
        expect(state.chat).toEqual({ bindedBotPreset: '', bindedPersona: 'persona-id' })
        expect(bindPersonaToCurrentChat(-1)).toBe(true)
        expect(state.chat).toEqual({ bindedBotPreset: '', bindedPersona: '' })
    })

    it('does not change bindings for a missing chat or an invalid preset', () => {
        state.chat = { bindedBotPreset: 'prompt-id', bindedPersona: 'persona-id' }
        expect(bindPromptPresetToCurrentChat('missing')).toBe(false)
        expect(bindPersonaToCurrentChat(-2)).toBe(false)
        expect(state.chat).toEqual({ bindedBotPreset: 'prompt-id', bindedPersona: 'persona-id' })
        state.chat = null
        expect(bindPromptPresetToCurrentChat('')).toBe(false)
        expect(bindPersonaToCurrentChat(-1)).toBe(false)
        expect(state.notifySuccess).not.toHaveBeenCalled()
    })
})
