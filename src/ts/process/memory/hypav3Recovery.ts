import { stripThoughts } from '../../../../shared/thoughts.mjs'
import type { Chat, character } from 'src/ts/storage/database.svelte'
import { saveChatToServer } from 'src/ts/storage/chatStorage'
import { consumeRecoverableAuxiliaryGeneration, resolveRecoverableAuxiliaryGenerations } from '../revenant/auxiliary'
import { isRevenantHypaV3SummaryOperation, type RecoverableAuxiliaryJob } from '../revenant'
import type { SerializableHypaV3Data } from './hypav3Data'

function sameMemoSet(left: (string | null)[], right: (string | null)[]): boolean {
  if (left.length !== right.length) return false
  const rightSet = new Set(right)
  return left.every(memo => rightSet.has(memo))
}

const hypaRecoveryCheckedAt = new Map<string, number>()
const hypaRecoveryInFlight = new Map<string, Promise<number>>()
export interface HypaV3RecoveryOptions {
  workflowId?: string
  rejectFailed?: boolean
  force?: boolean
  onJobUpdate?: (job: RecoverableAuxiliaryJob) => void
}

/** Adds summaries whose server jobs finished while no client was waiting. */
export async function recoverHypaV3SummaryJobs(
  char: character,
  room: Chat,
  options: HypaV3RecoveryOptions = {},
): Promise<number> {
  if (!char?.chaId || !room?.id) return 0
  const recoveryKey = `${char.chaId}/${room.id}/${options.workflowId ?? ''}/${options.rejectFailed ? 'strict' : 'normal'}`
  const existing = hypaRecoveryInFlight.get(recoveryKey)
  if (existing) return existing
  if (!options.force && Date.now() - (hypaRecoveryCheckedAt.get(recoveryKey) ?? 0) < 2000) return 0
  hypaRecoveryCheckedAt.set(recoveryKey, Date.now())
  const recovery = (async () => {
    const jobs = await resolveRecoverableAuxiliaryGenerations({
      jobType: 'memory',
      isContext: isRevenantHypaV3SummaryOperation,
      matchesContext: context =>
        context.purpose !== 'query' && context.characterId === char.chaId && context.roomId === room.id,
      matchesJob: job => !options.workflowId || job.workflowId === options.workflowId,
      force: options.force,
      onJobUpdate: options.onJobUpdate,
    })
    const consumedJobIds: string[] = []
    let shouldPersist = false
    let recovered = 0
    let failedJob: (typeof jobs)[number] | undefined
    for (const job of jobs) {
      const context = job.operationContext
      const projectedContent = job.projection?.content ?? ''
      if (job.status === 'generated' && projectedContent.trim()) {
        const serialData: SerializableHypaV3Data = room.hypaV3Data ?? { summaries: [] }
        const alreadyApplied = serialData.summaries.some(summary => sameMemoSet(summary.chatMemos, context.chatMemos))
        if (!alreadyApplied) {
          const text = stripThoughts(projectedContent).trim()
          if (text) {
            serialData.summaries.push({
              text,
              chatMemos: [...context.chatMemos],
              isImportant: false,
            })
            room.hypaV3Data = serialData
            recovered += 1
          }
        }
        // Persist even if already applied so retries can consume the completed job.
        shouldPersist = true
      } else if (options.rejectFailed) failedJob ??= job
      consumedJobIds.push(job.jobId)
    }
    if (shouldPersist) {
      if (!char.chats.some(chat => chat?.id === room.id)) {
        throw new Error(`HypaV3 recovery target chat not found: ${room.id}`)
      }
      await saveChatToServer(char.chaId, room.id, room)
    }
    for (const jobId of consumedJobIds) {
      await consumeRecoverableAuxiliaryGeneration(jobId)
    }
    if (failedJob) {
      throw new Error(
        `HypaV3 provider job ${failedJob.jobId} ended as ${failedJob.status}; automatic retry is disabled.`,
      )
    }
    return recovered
  })().finally(() => {
    hypaRecoveryInFlight.delete(recoveryKey)
  })
  hypaRecoveryInFlight.set(recoveryKey, recovery)
  return recovery
}
