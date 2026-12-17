import { describe, expect, it } from 'vitest'
import {
  clientActionRecoveryMode,
  MAIN_JOB_REGISTRATION_GRACE_MS,
  shouldDiscardTerminalWorkflowJob,
  shouldWaitForMainJobRegistration,
} from './chatRecoveryPolicy'

describe('revenant chat recovery policy', () => {
  it('waits briefly for job registration without allowing pre-model recovery', () => {
    const createdAt = 10_000
    expect(shouldWaitForMainJobRegistration(createdAt, createdAt + MAIN_JOB_REGISTRATION_GRACE_MS - 1)).toBe(true)
    expect(shouldWaitForMainJobRegistration(createdAt, createdAt + MAIN_JOB_REGISTRATION_GRACE_MS)).toBe(false)
  })

  it('recovers post-model client actions in the background while a main projection exists', () => {
    expect(clientActionRecoveryMode(true, 1)).toBe('background')
    expect(clientActionRecoveryMode(true, 0)).toBe('blocking')
    expect(clientActionRecoveryMode(false, 1)).toBe('none')
  })

  it('discards only inactive jobs whose workflow can no longer materialize', () => {
    expect(shouldDiscardTerminalWorkflowJob('cancelled', false)).toBe(true)
    expect(shouldDiscardTerminalWorkflowJob('failed', false)).toBe(true)
    expect(shouldDiscardTerminalWorkflowJob('completed', false)).toBe(false)
    expect(shouldDiscardTerminalWorkflowJob('active', false)).toBe(false)
    expect(shouldDiscardTerminalWorkflowJob('cancelled', true)).toBe(false)
  })
})
