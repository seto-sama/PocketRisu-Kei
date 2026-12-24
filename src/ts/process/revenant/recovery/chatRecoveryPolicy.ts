import type { RevenantJobStatus, RevenantWorkflowStatus } from '../types'
import { revenantTerminalRequestOutcome } from '../jobStatus'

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
export type RecoveryStatusAction = 'start' | 'done' | 'failed' | 'aborted' | 'none'

export function recoveryStatusAction(
  status: RevenantJobStatus,
  wasObserved: boolean,
  options: { startQueued?: boolean } = {},
): RecoveryStatusAction {
  if (status === 'generating') return 'start'
  if (status === 'queued') return options.startQueued === false ? 'none' : 'start'
  if (!wasObserved) return 'none'
  return revenantTerminalRequestOutcome(status) ?? 'none'
}

/** Terminal workflows cannot publish another generation result. */
export function shouldDiscardTerminalWorkflowJob(
  workflowStatus: RevenantWorkflowStatus | undefined,
  jobIsActive: boolean,
): boolean {
  return !jobIsActive && (workflowStatus === 'cancelled' || workflowStatus === 'failed')
}
