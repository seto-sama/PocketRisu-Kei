import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRequestCancellation } from '../../status/requestStatusActions'
import { finishRevenantWorkflow } from './workflow/workflow'
import { requestRevenantJobCancel } from './transport/client'
import {
  clearStatus,
  requestStatuses,
  settleRequestStatusTokenization,
  stopStatusTimer,
} from '../../status/requestStatus'
import {
  finishRevenantWorkflowRequestStatuses,
  registerRevenantRequestStatus,
  resetRevenantRequestStatusSessionsForTest,
  resolveRevenantTerminalRequestOutcome,
} from './jobStatus'

vi.mock('./workflow/workflow', () => ({ finishRevenantWorkflow: vi.fn() }))
vi.mock('./transport/client', () => ({ requestRevenantJobCancel: vi.fn() }))

afterEach(async () => {
  await settleRequestStatusTokenization()
  for (const id of requestStatuses.keys()) clearStatus(id)
  stopStatusTimer()
  resetRevenantRequestStatusSessionsForTest()
})

describe('revenantTerminalRequestOutcome', () => {
  it('lets the durable server downgrade clean EOF without masking local failures', () => {
    expect(resolveRevenantTerminalRequestOutcome('done', 'cancelled')).toBe('aborted')
    expect(resolveRevenantTerminalRequestOutcome('done', 'failed_partial')).toBe('failed')
    expect(resolveRevenantTerminalRequestOutcome('failed', 'generated')).toBe('failed')
  })

  it('applies a workflow terminal fallback to a job observer registered late', () => {
    finishRevenantWorkflowRequestStatuses({
      workflowId: 'workflow-fast',
      roomId: 'room-1',
      outcome: 'done',
      endedAt: 20,
    })
    registerRevenantRequestStatus({
      jobId: 'job-fast',
      statusId: 'message-fast',
      workflowId: 'workflow-fast',
      roomId: 'room-1',
      kind: 'main',
      startedAt: 10,
    })
    expect(requestStatuses.get('message-fast')).toMatchObject({
      phase: 'done',
      endedAt: 20,
    })
  })
})

it('targets the recovered workflow or standalone job belonging to the selected toast', async () => {
  const request = { roomId: 'room', kind: 'main' as const, startedAt: Date.now() }
  registerRevenantRequestStatus({ ...request, statusId: 'a', jobId: 'first', workflowId: 'workflow' })
  registerRevenantRequestStatus({ ...request, statusId: 'b', jobId: 'second' })
  await getRequestCancellation('a')!()
  expect(finishRevenantWorkflow).toHaveBeenCalledWith('workflow', 'cancelled')
  expect(requestRevenantJobCancel).not.toHaveBeenCalled()
  await getRequestCancellation('b')!()
  expect(requestRevenantJobCancel).toHaveBeenCalledWith('second')
})
