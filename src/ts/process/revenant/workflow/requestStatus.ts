import { getDatabase } from '../../../storage/database.svelte'
import { requestStatuses, requestStatusIdForJob, type RequestKind } from '../../../status/requestStatus'
import {
    finishRevenantJobRequestStatus,
    finishRevenantWorkflowRequestStatuses,
    registerRevenantRequestStatus,
} from '../jobStatus'
import type { RevenantWorkflowRequestJob } from '../types'
import { getRevenantWorkflowRequestStatus } from './workflow'
import { sleep } from '../../../sleep'

const observations = new Set<string>()

function requestKind(job: RevenantWorkflowRequestJob): RequestKind {
    switch (job.jobType) {
        case 'model':
            return 'main'
        case 'memory':
            return 'memory'
        case 'translate':
            return 'translate'
        default:
            return 'sub'
    }
}

function updateWorkflowRequestStatus(job: RevenantWorkflowRequestJob): void {
    const statusId = requestStatusIdForJob(job)
    if (job.status === 'queued') return
    if (job.status === 'generating') {
        registerRevenantRequestStatus({
            jobId: job.jobId,
            statusId,
            workflowId: job.workflowId,
            roomId: job.roomId,
            kind: requestKind(job),
            label: job.generationInfo?.model,
            startedAt: job.dispatchedAt ?? job.createdAt,
        })
    } else {
        const entry = requestStatuses.get(statusId)
        // Retried streams publish their own terminal result. Even the newest job in a
        // delayed snapshot may precede the current attempt; workflow completion is the fallback.
        if (!entry || entry.retryAttempt) return
        finishRevenantJobRequestStatus(
            job.jobId,
            {
                status: job.status,
                finishReason: job.error,
            },
            statusId,
        )
    }
}

export function observeRevenantWorkflowRequests(workflowId: string, signal?: AbortSignal): void {
    if (getDatabase().showRequestStatus === false || observations.has(workflowId)) return
    observations.add(workflowId)
    void (async () => {
        while (!signal?.aborted) {
            const snapshot = await getRevenantWorkflowRequestStatus(workflowId, signal)
            if (signal?.aborted) return
            const latestJobs = new Map<string, RevenantWorkflowRequestJob>()
            for (const job of snapshot.jobs) {
                const statusId = requestStatusIdForJob(job)
                const previous = latestJobs.get(statusId)
                if (!previous || job.createdAt >= previous.createdAt) latestJobs.set(statusId, job)
            }
            latestJobs.forEach(updateWorkflowRequestStatus)
            if (snapshot.status !== 'active') {
                finishRevenantWorkflowRequestStatuses({
                    workflowId,
                    roomId: snapshot.roomId,
                    outcome:
                        snapshot.status === 'completed'
                            ? 'done'
                            : snapshot.status === 'cancelled'
                              ? 'aborted'
                              : 'failed',
                })
                return
            }
            await sleep(500)
        }
    })()
        .catch(error => {
            if (!signal?.aborted) console.warn('[GenerationJob] Workflow request status unavailable:', error)
        })
        .finally(() => observations.delete(workflowId))
}
