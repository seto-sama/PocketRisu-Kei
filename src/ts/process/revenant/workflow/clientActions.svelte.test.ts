// @vitest-environment happy-dom
import type { character } from '../../../storage/database.svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveConflictState } from '../../../storage/saveConflict.svelte'
import type { RevenantWorkflow } from '../types'
import { serviceRevenantClientActions } from './clientActions.svelte'

const mocks = vi.hoisted(() => ({ claim: vi.fn(), resolve: vi.fn(), alertInput: vi.fn() }))
vi.mock('./workflow', async importOriginal => ({
    ...(await importOriginal<typeof import('./workflow')>()),
    claimRevenantWorkflowClientAction: mocks.claim,
    resolveRevenantWorkflowClientAction: mocks.resolve,
}))
vi.mock('../../../alert.svelte', () => ({
    alertConfirm: vi.fn(),
    alertError: vi.fn(),
    alertInput: mocks.alertInput,
    alertNormal: vi.fn(),
    alertSelect: vi.fn(),
}))
vi.mock('../../modules', () => ({
    getModules: () => [],
    getModuleTriggers: () => [],
    getModuleRegexScripts: () => [],
    moduleUpdate: vi.fn(),
}))

afterEach(() => {
    saveConflictState.current?.complete(null)
    vi.clearAllMocks()
})

describe('generation variable conflict action', () => {
    it.each([{ choices: ['local' as const] }, { choices: null }])(
        'uses the existing comparison dialog and acknowledges choices: %j',
        async ({ choices }) => {
            const action = {
                schemaVersion: 1,
                actionId: 'materialize.conflict:example',
                kind: 'ui.resolve-conflict',
                payload: { conflicts: [{ path: ['scriptstate', '$score'], base: '10', local: '13', server: '20' }] },
            }
            const workflow = {
                workflowId: 'workflow-1',
                roomId: 'room-1',
                steps: [{ key: 'message.materialize', status: 'waiting_client', metadata: { action } }],
            } as unknown as RevenantWorkflow
            mocks.claim.mockResolvedValue({ action })
            mocks.resolve.mockResolvedValue(true)

            const pending = serviceRevenantClientActions(workflow, {} as character)
            await expect.poll(() => saveConflictState.current).not.toBeNull()
            const dialog = saveConflictState.current!
            expect(dialog.items[0].blocks[0]).toMatchObject({ local: { text: '13' }, server: { text: '20' } })
            dialog.complete(choices)

            await expect(pending).resolves.toBe(true)
            expect(mocks.resolve).toHaveBeenCalledWith('workflow-1', 'message.materialize', action.actionId, choices)
        },
    )
})

it('uses a replayed Lua alertInput default in the shared prompt', async () => {
    const action = {
        schemaVersion: 1,
        actionId: 'output.transform.ui.input:0',
        kind: 'ui.input',
        payload: { message: 'Preset name', defaultValue: 'Existing name' },
    }
    const workflow = {
        workflowId: 'workflow-input',
        roomId: 'room-1',
        steps: [{ key: 'output.transform', status: 'waiting_client', metadata: { action } }],
    } as unknown as RevenantWorkflow
    mocks.claim.mockResolvedValue({ action })
    mocks.alertInput.mockResolvedValue('Typed name')
    mocks.resolve.mockResolvedValue(true)

    await expect(serviceRevenantClientActions(workflow, {} as character)).resolves.toBe(true)

    expect(mocks.alertInput).toHaveBeenCalledExactlyOnceWith('Preset name', undefined, 'Existing name')
    expect(mocks.resolve).toHaveBeenCalledWith('workflow-input', 'output.transform', action.actionId, 'Typed name')
})
