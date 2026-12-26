import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chat } from './storage/database.svelte'

const state = vi.hoisted(() => ({
  chat: null as Record<string, unknown> | null,
  database: {
    botPresets: [] as Array<{ id?: string }>,
    personas: [] as Array<{ id?: string }>,
    defaultModelBinding: undefined as { main: string } | undefined,
  },
  notifySuccess: vi.fn(),
}))

vi.mock('./storage/database.svelte', () => ({
  getCurrentChat: () => state.chat,
  getDatabase: () => state.database,
}))
vi.mock('./alert.svelte', () => ({ notifySuccess: state.notifySuccess }))

import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat, selectModelPreset } from './chatBindings'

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

  it('changes the default models without a chat and leaves them alone with one', () => {
    const slots = ['main', 'sub', 'memory'] as const
    const models = (name: string) => ({ main: `${name}-main`, sub: `${name}-sub`, aux: { memory: `${name}-memory` } })
    for (const slot of slots) selectModelPreset(`global-${slot}`, slot, null)
    expect(state.chat).toEqual({})
    for (const slot of slots) selectModelPreset(`room-${slot}`, slot, state.chat as unknown as Chat)
    expect(state.chat).toMatchObject({ modelBinding: models('room') })
    expect(state.database.defaultModelBinding).toMatchObject(models('global'))
  })
})
