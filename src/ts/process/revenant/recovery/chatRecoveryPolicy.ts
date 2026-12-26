import type { RevenantWorkflowStatus } from '../types'

export const MAIN_JOB_REGISTRATION_GRACE_MS = 5000

/** Prompt work stays local; wait only for its adjacent job registration call. */
export function shouldWaitForMainJobRegistration(workflowCreatedAt: number, now = Date.now()): boolean {
  return now - workflowCreatedAt < MAIN_JOB_REGISTRATION_GRACE_MS
}

/** Longer than the longest backoff delay. */
export const FAILED_JOB_RETRY_GRACE_MS = 15_000
export type ClientActionRecoveryMode = 'none' | 'blocking' | 'background'

export function clientActionRecoveryMode(
  hasWaitingClientStep: boolean,
  recoverableMainJobCount: number,
): ClientActionRecoveryMode {
  if (!hasWaitingClientStep) return 'none'
  return recoverableMainJobCount > 0 ? 'background' : 'blocking'
}
/** Terminal workflows cannot publish another generation result. */
export function shouldDiscardTerminalWorkflowJob(
  workflowStatus: RevenantWorkflowStatus | undefined,
  jobIsActive: boolean,
): boolean {
  return !jobIsActive && (workflowStatus === 'cancelled' || workflowStatus === 'failed')
}
