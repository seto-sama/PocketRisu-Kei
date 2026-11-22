const UNREGISTERED_WORKFLOW_TIMEOUT_MS = 30_000;

function hasRegisteredMainJob(jobs) {
    return jobs.some(job => job?.jobType === 'model');
}

// Image workflows run without a model job, so they never wait for one to register.
function isAwaitingMainJob(workflow, jobs) {
    return !hasRegisteredMainJob(jobs) && workflow.context?.kind !== 'image-generation';
}

function isUnregisteredWorkflowExpired(workflow, jobs, now = Date.now()) {
    return isAwaitingMainJob(workflow, jobs)
        && now - workflow.createdAt >= UNREGISTERED_WORKFLOW_TIMEOUT_MS;
}

function getUnregisteredWorkflowRetryAfterMs(workflow, jobs, now = Date.now()) {
    if (!isAwaitingMainJob(workflow, jobs)) return undefined;
    return Math.max(0, UNREGISTERED_WORKFLOW_TIMEOUT_MS - (now - workflow.createdAt));
}

function findReusableActiveMainJob(jobs, request) {
    if (
        request.jobType !== 'model'
        || !request.workflowId
        || request.workflowStepKey !== 'model.main'
    ) return undefined;
    return jobs.find(job =>
        job.jobType === 'model'
        && job.workflowId === request.workflowId
        && job.workflowStepKey === 'model.main'
        && job.characterId === request.characterId
        && job.roomId === request.roomId
        && ['queued', 'generating'].includes(job.status));
}

function shouldSupersedeFailedActiveWorkflow(workflow, jobs) {
    const mainJobs = jobs.filter(job => job?.jobType === 'model');
    if (mainJobs.length === 0) return false;
    if (mainJobs.some(job => ['queued', 'generating'].includes(job.status))) return false;
    const failedStep = workflow?.steps?.some(step =>
        (step.key === 'model.main' || step.key === 'message.materialize')
        && step.status === 'failed');
    return failedStep === true;
}

export {
    UNREGISTERED_WORKFLOW_TIMEOUT_MS,
    findReusableActiveMainJob,
    getUnregisteredWorkflowRetryAfterMs,
    hasRegisteredMainJob,
    isAwaitingMainJob,
    isUnregisteredWorkflowExpired,
    shouldSupersedeFailedActiveWorkflow,
};
