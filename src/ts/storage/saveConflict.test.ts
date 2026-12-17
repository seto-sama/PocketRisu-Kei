import { afterEach, describe, expect, it } from 'vitest'
import { createDelta } from '../../../shared/guardedDelta.mjs'
import {
  chooseConflictComparison,
  chooseEntitySaveConflict,
  prepareSaveConflict,
  SaveConflictCancelledError,
  saveConflictState,
} from './saveConflict.svelte'

async function waitForDialog(title: string) {
  await expect.poll(() => saveConflictState.current?.title).toBe(title)
  return saveConflictState.current!
}

const comparison = (title: string) => ({
  title,
  items: [
    {
      label: 'Name',
      blocks: [
        {
          server: { name: 'Name', type: 'Text', text: 'Server value' },
          local: { name: 'Name', type: 'Text', text: 'Local value' },
        },
      ],
    },
  ],
})

afterEach(() => {
  saveConflictState.current?.complete(null)
})

describe('save conflict choices', () => {
  it('resolves fields individually and keeps independent changes from both sides', () => {
    const base = { toggles: { a: 'off', b: 'off' }, note: '', serverNote: '' }
    const local = { ...base, toggles: { a: 'mine', b: 'mine' }, note: 'local note' }
    const server = { ...base, toggles: { a: 'server', b: 'server' }, serverNote: 'remote note' }
    const plan = prepareSaveConflict(base, createDelta(base, local), server)
    expect(plan.items.map(item => item.path)).toEqual([
      ['toggles', 'a'],
      ['toggles', 'b'],
    ])
    const resolved = plan.resolve(['server', 'local'])
    expect(resolved).toEqual({ toggles: { a: 'server', b: 'mine' }, note: 'local note', serverNote: 'remote note' })
  })

  it('supports a deleted message and a parent deleted on the server without discarding other changes', () => {
    const message = { chatId: 'm', data: 'before' }
    const kept = { chatId: 'kept', data: 'unchanged' },
      added = { chatId: 'image', data: 'new image' }
    const base = { message: [message, kept], settings: { prompt: 'before' }, note: '' }
    const local = { message: [kept], settings: { prompt: 'mine' }, note: 'local note' }
    const server = { message: [added, { ...message, data: 'remote' }, kept], note: '' }
    const plan = prepareSaveConflict<unknown>(base, createDelta(base, local), server)
    expect(plan.items).toHaveLength(2)
    expect(plan.resolve(['server', 'local'])).toEqual({
      message: server.message,
      settings: local.settings,
      note: 'local note',
    })
    expect(plan.resolve(['local', 'server'])).toEqual({ message: [added, kept], note: 'local note' })
  })

  it('compares a whole message when different fields of that message changed', () => {
    const base = { message: [{ chatId: 'm', data: 'before', translated: 'before' }] }
    const local = { message: [{ ...base.message[0], data: 'mine' }] }
    const server = { message: [{ ...base.message[0], translated: 'server' }] }
    const plan = prepareSaveConflict(base, createDelta(base, local), server)
    expect(plan.items).toHaveLength(1)
    expect(plan.resolve(['server'])).toEqual(server)
    expect(plan.resolve(['local'])).toEqual(local)
  })

  it('resolves concurrent order changes while preserving independent message edits', () => {
    const a = { chatId: 'a', data: 'a' },
      b = { chatId: 'b', data: 'b' },
      c = { chatId: 'c', data: 'c' }
    const base = { message: [a, b, c] }
    const local = { message: [c, { ...a, data: 'mine' }, b] }
    const server = { message: [b, c, a] }
    const plan = prepareSaveConflict(base, createDelta(base, local), server)
    expect(plan.items.map(item => item.kind)).toEqual(['order'])
    expect(plan.resolve(['server']).message).toEqual([b, c, { ...a, data: 'mine' }])
    expect(plan.resolve(['local']).message).toEqual(local.message)
  })

  it('serializes dialogs and an aborted queued request cannot close the active dialog', async () => {
    const firstShown = waitForDialog('First comparison')
    const firstPending = chooseConflictComparison(comparison('First comparison'))
    const first = await firstShown
    const controller = new AbortController()
    const secondPending = chooseConflictComparison(comparison('Second comparison'), controller.signal)
    controller.abort()
    expect(saveConflictState.current?.title).toBe('First comparison')
    first.complete(['local'])
    await expect(firstPending).resolves.toEqual(['local'])
    await expect(secondPending).rejects.toBeInstanceOf(SaveConflictCancelledError)
    expect(saveConflictState.current).toBeNull()
  })
})

it('merges independent edits across native entities', async () => {
  const base = { language: 'en', future: { kept: true }, modules: [{ id: 'm', name: 'Original' }], characters: [] }
  const local = { ...base, language: 'ko' }
  const server = { ...base, modules: [{ id: 'm', name: 'Remote edit' }] }
  expect(await chooseEntitySaveConflict(base, local, server)).toEqual({ ...server, language: 'ko' })
})
