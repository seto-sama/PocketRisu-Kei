// @vitest-environment happy-dom
import type { character } from '../../../storage/chatTypes'
import type { Database } from '../../../storage/database.svelte'
import { DBState } from '../../../stores.svelte'
import { afterEach, expect, it, vi } from 'vitest'
import { saveConflictState } from '../../../storage/saveConflict.svelte'
import type { RevenantWorkflow } from '../types'
import { serviceRevenantClientActions } from './clientActions.svelte'

const mocks = vi.hoisted(() => ({ claim: vi.fn(), resolve: vi.fn(), alertInput: vi.fn(), save: vi.fn() }))
vi.mock('./workflow', async importOriginal => ({
  ...(await importOriginal<typeof import('./workflow')>()),
  claimRevenantWorkflowClientAction: mocks.claim,
  resolveRevenantWorkflowClientAction: mocks.resolve,
}))
vi.mock('../../../alert.svelte', () => ({
  alertInput: mocks.alertInput,
}))
vi.mock(import('../../../storage/databaseSave.svelte'), async importOriginal => ({
  ...(await importOriginal()),
  requestImmediateSave: mocks.save,
}))

afterEach(() => {
  saveConflictState.current?.complete(null)
  vi.clearAllMocks()
})

function runAction(key: string, kind: string, payload: object, owner = {} as character) {
  const action = { schemaVersion: 1, actionId: 'action', kind, payload }
  const workflow = {
    workflowId: 'workflow',
    characterId: owner.chaId,
    roomId: 'room-1',
    steps: [{ key, status: 'waiting_client', metadata: { action } }],
  } as unknown as RevenantWorkflow
  mocks.claim.mockResolvedValue({ action })
  return serviceRevenantClientActions(workflow, owner)
}

it.each([{ choices: ['local' as const] }, { choices: null }])(
  'acknowledges the conflict dialog selection %j',
  async ({ choices }) => {
    const pending = runAction('message.materialize', 'ui.resolve-conflict', {
      conflicts: [{ path: ['scriptstate', '$score'], base: '10', local: '13', server: '20' }],
    })
    await expect.poll(() => saveConflictState.current).not.toBeNull()
    const dialog = saveConflictState.current!
    expect(dialog.items[0].blocks[0]).toMatchObject({ local: { text: '13' }, server: { text: '20' } })
    dialog.complete(choices)
    await expect(pending).resolves.toBe(true)
    expect(mocks.resolve).toHaveBeenCalledWith('workflow', 'message.materialize', 'action', choices)
  },
)

it('uses a replayed Lua alertInput default in the shared prompt', async () => {
  mocks.alertInput.mockResolvedValue('Typed name')
  await runAction('output.transform', 'ui.input', { message: 'Preset name', defaultValue: 'Existing name' })
  expect(mocks.alertInput).toHaveBeenCalledExactlyOnceWith('Preset name', undefined, 'Existing name')
  expect(mocks.resolve).toHaveBeenCalledWith('workflow', 'output.transform', 'action', 'Typed name')
})

it('runs a command on the workflow chat and saves it', async () => {
  const owner = { chaId: 'owner', type: 'character', chats: [{ id: 'open' }, { id: 'room-1' }] } as unknown as character
  DBState.db = { characters: [owner], modules: [], personas: [], globalChatVariables: {} } as unknown as Database
  await runAction('output.trigger', 'ui.command', { command: '/setvar key=score 3' }, owner)
  expect(DBState.db.characters[0].chats.map(chat => chat.scriptstate)).toEqual([undefined, { $score: '3' }])
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith({
    characterIds: ['owner'],
    chatTargets: [{ characterId: 'owner', chatId: 'room-1' }],
  })
})
