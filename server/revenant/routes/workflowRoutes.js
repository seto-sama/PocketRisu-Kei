import {
    createGenerationWorkflow,
    getGenerationWorkflow,
    getActiveGenerationWorkflow,
    listActiveGenerationWorkflows,
    claimGenerationWorkflowClientAction,
    resolveGenerationWorkflowClientAction,
    consumeGenerationWorkflowClientActionJobs,
    updateGenerationWorkflowStep,
    putGenerationWorkflowExecution,
    getGenerationWorkflowExecution,
    listGenerationWorkflowJobs,
    acknowledgeTerminalGenerationJobsForRoom,
} from '../generationDb.js';
import {
    isValidRevenantWorkflowKey,
    normalizeRevenantHypaExecutionRecipe,
    normalizeRevenantWorkflowContext,
    normalizeRevenantWorkflowPlan,
    normalizeRevenantWorkflowStepUpdate,
    normalizeRevenantWorkflowTerminalStatus,
    resolveRevenantPostprocessChat,
} from '../generation.js';
import {
    getUnregisteredWorkflowRetryAfterMs,
    hasRegisteredMainJob,
    isAwaitingMainJob,
    isUnregisteredWorkflowExpired,
    shouldSupersedeFailedActiveWorkflow,
} from './policy.js';
import { codes, sendApiError } from '../../utils/apiErrors.js';

// Merge bases and postprocess checkpoints stay on the server, including during recovery.
function clientWorkflow(workflow) {
    if (workflow.context?.kind !== 'chat-generation') return workflow;
    const { postprocess: _postprocess, ...context } = workflow.context;
    const steps = workflow.steps.map(step => {
        if (!step.metadata) return step;
        const { chat: _chat, responses: _responses, ...metadata } = step.metadata;
        return { ...step, metadata };
    });
    return { ...workflow, context, steps };
}

function sendInputError(res, error) {
    if (error?.code === codes.CHAT_CONTENT_CHANGED) return sendApiError(res, 409, error.code);
    return res.status(error?.httpStatus || 500).send({ error: error?.message || 'Failed to prepare workflow input' });
}

function installRevenantWorkflowRoutes(app, deps) {
    const {
        checkProxyAuth,
        requireSyncClientId,
        scheduleHypaWorkflowExecution,
        scheduleRevenantPostprocess = () => {},
        scheduleImageGenerationWorkflow = () => {},
        notifyRevenantWorkflowUpdated = () => {},
        terminateGenerationWorkflow,
        commitWorkflowInput = async () => {
            throw new Error('Workflow input commit service unavailable');
        },
        isSyncClientConnected,
        randomUUID,
        getWorkflowRequestStatusWorkflow = getGenerationWorkflow,
        getWorkflowRequestStatusJobs = listGenerationWorkflowJobs,
    } = deps;
    // Reclaim capacity left by abandoned chat submissions.
    async function expireUnregisteredWorkflows() {
        for (const workflow of listActiveGenerationWorkflows()) {
            if (!isUnregisteredWorkflowExpired(workflow, listGenerationWorkflowJobs(workflow.workflowId))) continue;
            await terminateGenerationWorkflow(workflow.workflowId, 'failed');
            notifyRevenantWorkflowUpdated(getGenerationWorkflow(workflow.workflowId));
        }
    }

    const sendWorkflowNotFound = res =>
        sendApiError(res, 404, codes.REVENANT_WORKFLOW_NOT_FOUND);

    app.post('/api/generation/zodiacs', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const characterId = typeof req.body?.characterId === 'string' ? req.body.characterId : '';
        const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId : '';
        const plan = normalizeRevenantWorkflowPlan(req.body?.plan);
        const submitted = normalizeRevenantWorkflowContext(req.body?.context, characterId, roomId);
        const invalid = () => res.status(400).send({ error: 'characterId, roomId, plan, and workflow context are required' });
        if (!characterId || !roomId || !plan || !submitted) return invalid();

        const { inputCommit, ...context } = submitted;
        let inputChat;
        if (inputCommit) {
            try {
                inputChat = await deps.restoreGenerationInput(characterId, roomId, inputCommit);
            } catch (error) {
                return sendInputError(res, error);
            }
            if (resolveRevenantPostprocessChat(context, inputChat)?.id !== roomId) return invalid();
        }
        await expireUnregisteredWorkflows();
        acknowledgeTerminalGenerationJobsForRoom(characterId, roomId);
        const input = {
            workflowId: randomUUID(),
            characterId,
            roomId,
            plan,
            context,
            inputChat,
        };
        let result = createGenerationWorkflow(input);
        if (result.busy) {
            const jobs = listGenerationWorkflowJobs(result.workflow.workflowId);
            if (shouldSupersedeFailedActiveWorkflow(result.workflow, jobs)) {
                await terminateGenerationWorkflow(result.workflow.workflowId, 'failed');
                notifyRevenantWorkflowUpdated(getGenerationWorkflow(result.workflow.workflowId));
                acknowledgeTerminalGenerationJobsForRoom(characterId, roomId);
                result = createGenerationWorkflow({
                    ...input,
                    workflowId: randomUUID(),
                });
            }
        }
        if (!result.busy && context.kind === 'image-generation') {
            const actionId = `image-generation:${context.operationId}`;
            updateGenerationWorkflowStep(result.workflow.workflowId, 'image.generate', {
                status: 'running',
                metadata: {
                    schemaVersion: 1,
                    action: {
                        schemaVersion: 1,
                        actionId,
                        kind: 'image.generate',
                        payload: {
                            prompt: context.prompt,
                            negativePrompt: context.negativePrompt,
                            name: context.name,
                            orientation: context.orientation,
                            characters: context.characters,
                            use_coords: context.use_coords,
                            seed: context.seed,
                            target: context.target,
                            messageId: context.messageId,
                            bridgeId: context.comfyBridgeId,
                        },
                    },
                },
            });
            result = { ...result, workflow: getGenerationWorkflow(result.workflow.workflowId) };
            scheduleImageGenerationWorkflow(result.workflow.workflowId);
        }
        if (result.busy) {
            const jobs = listGenerationWorkflowJobs(result.workflow.workflowId);
            const hasMainJob = hasRegisteredMainJob(jobs);
            const retryAfterMs = getUnregisteredWorkflowRetryAfterMs(
                result.workflow,
                jobs,
            );
            res.status(409).send({
                error: 'A generation workflow is already active for this room',
                ...(hasMainJob ? { workflow: clientWorkflow(result.workflow) } : {}),
                ...(retryAfterMs === undefined ? {} : {
                    busyReason: 'main_job_unregistered',
                    retryAfterMs,
                }),
            });
            return;
        }
        if (inputCommit) {
            try {
                result.workflow = await commitWorkflowInput(result.workflow, inputCommit);
            } catch (error) {
                notifyRevenantWorkflowUpdated(getGenerationWorkflow(result.workflow.workflowId));
                return sendInputError(res, error);
            }
        }
        res.send({ workflow: clientWorkflow(result.workflow) });
    });

    app.get('/api/generation/zodiacs/active', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        const characterId = typeof req.query?.characterId === 'string' ? req.query.characterId : '';
        const roomId = typeof req.query?.roomId === 'string' ? req.query.roomId : '';
        if (!characterId || !roomId) {
            res.status(400).send({ error: 'characterId and roomId are required' });
            return;
        }
        const workflow = getActiveGenerationWorkflow(characterId, roomId);
        if (!workflow) {
            res.send({ workflow: null });
            return;
        }
        // The pre-job window belongs to the submitting page; other browsers cannot recover it.
        res.send({ workflow: isAwaitingMainJob(workflow, listGenerationWorkflowJobs(workflow.workflowId)) ? null : clientWorkflow(workflow) });
    });

    app.get('/api/generation/zodiacs/:workflowId', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        const workflow = getGenerationWorkflow(req.params.workflowId);
        if (!workflow) {
            sendWorkflowNotFound(res);
            return;
        }
        res.send({ workflow: clientWorkflow(workflow) });
    });

    app.get('/api/generation/zodiacs/:workflowId/request-status', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        const workflow = getWorkflowRequestStatusWorkflow(req.params.workflowId, false);
        if (!workflow) {
            sendWorkflowNotFound(res);
            return;
        }
        const jobs = getWorkflowRequestStatusJobs(workflow.workflowId).map(job => ({
            jobId: job.jobId, chatId: job.chatId, jobType: job.jobType,
            workflowId: workflow.workflowId, roomId: job.roomId || workflow.roomId,
            status: job.status, generationInfo: { model: job.generationInfo?.model },
            createdAt: job.createdAt, dispatchedAt: job.dispatchedAt,
            completedAt: job.completedAt, error: job.error || job.finishReason,
        }));
        res.send({ workflowId: workflow.workflowId,
            roomId: workflow.context?.target?.roomId || workflow.roomId, status: workflow.status, jobs });
    });

    app.patch('/api/generation/zodiacs/:workflowId/steps/:stepKey', async (req, res, next) => {
        if (!await checkProxyAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const stepKey = req.params.stepKey;
        const update = normalizeRevenantWorkflowStepUpdate(req.body);
        if (!isValidRevenantWorkflowKey(stepKey) || !update) {
            res.status(400).send({ error: 'Invalid generation workflow step update' });
            return;
        }
        try {
            if (!updateGenerationWorkflowStep(req.params.workflowId, stepKey, update)) {
                sendWorkflowNotFound(res);
                return;
            }
            res.send({ success: true });
        } catch (error) {
            if (String(error?.message || '').startsWith('Unknown generation workflow step:')) {
                res.status(404).send({ error: error.message });
                return;
            }
            next(error);
        }
    });

    app.post('/api/generation/zodiacs/:workflowId/steps/:stepKey/client-action/claim', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const stepKey = req.params.stepKey;
        const actionId = typeof req.body?.actionId === 'string' ? req.body.actionId : '';
        if (!isValidRevenantWorkflowKey(stepKey) || !isValidRevenantWorkflowKey(actionId)) {
            res.status(400).send({ error: 'Invalid workflow client action' });
            return;
        }
        const result = claimGenerationWorkflowClientAction(
            req.params.workflowId,
            stepKey,
            actionId,
            String(req.headers['x-sync-client-id'] || ''),
            undefined,
            isSyncClientConnected,
        );
        if (!result) {
            sendApiError(res, 404, codes.REVENANT_CLIENT_ACTION_NOT_FOUND);
            return;
        }
        if (result.busy) {
            res.status(409).send({ error: 'Workflow client action is already claimed', ...result });
            return;
        }
        res.send(result);
    });

    app.post('/api/generation/zodiacs/:workflowId/steps/:stepKey/client-action/resolve', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const stepKey = req.params.stepKey;
        const actionId = typeof req.body?.actionId === 'string' ? req.body.actionId : '';
        if (
            !isValidRevenantWorkflowKey(stepKey)
            || !isValidRevenantWorkflowKey(actionId)
            || !Object.prototype.hasOwnProperty.call(req.body || {}, 'response')
        ) {
            res.status(400).send({ error: 'Invalid workflow client action response' });
            return;
        }
        if (Buffer.byteLength(JSON.stringify(req.body.response)) > 8 * 1024 * 1024) {
            res.status(413).send({ error: 'Workflow client action response is too large' });
            return;
        }
        const delegatedAction = getGenerationWorkflow(req.params.workflowId)
            ?.steps?.find(step => step.key === stepKey)
            ?.metadata?.action;
        const result = resolveGenerationWorkflowClientAction(
            req.params.workflowId,
            stepKey,
            actionId,
            String(req.headers['x-sync-client-id'] || ''),
            req.body.response,
        );
        if (!result) {
            sendApiError(res, 404, codes.REVENANT_CLIENT_ACTION_NOT_FOUND);
            return;
        }
        if (result.staleClaim) {
            res.status(409).send({ error: 'Workflow client action claim is stale', ...result });
            return;
        }
        if (
            delegatedAction?.kind === 'provider.main'
            && req.body.response?.success !== true
        ) {
            const error = String(
                req.body.response?.result
                || 'Plugin provider did not dispatch a durable model request',
            );
            updateGenerationWorkflowStep(req.params.workflowId, stepKey, {
                status: 'failed',
                metadata: { schemaVersion: 1, error },
            });
            await terminateGenerationWorkflow(req.params.workflowId, 'failed');
            notifyRevenantWorkflowUpdated(getGenerationWorkflow(req.params.workflowId));
            res.send({ success: true, ...result });
            return;
        }
        consumeGenerationWorkflowClientActionJobs(req.params.workflowId, actionId);
        scheduleRevenantPostprocess();
        res.send({ success: true, ...result });
    });

    // Execution is server-owned, so any reconnected browser may finish or cancel it.
    app.post('/api/generation/zodiacs/:workflowId/finish', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const status = normalizeRevenantWorkflowTerminalStatus(req.body?.status);
        if (!status) {
            res.status(400).send({ error: 'Invalid terminal workflow status' });
            return;
        }
        if (!getGenerationWorkflow(req.params.workflowId, false)) {
            sendWorkflowNotFound(res);
            return;
        }
        const result = await terminateGenerationWorkflow(req.params.workflowId, status);
        notifyRevenantWorkflowUpdated(getGenerationWorkflow(req.params.workflowId));
        res.send({ success: true, ...(result.changed ? {} : { alreadyFinished: true }) });
    });

    app.put('/api/generation/zodiacs/:workflowId/hypav3-execution', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const recipe = normalizeRevenantHypaExecutionRecipe(req.body);
        if (!recipe) {
            res.status(400).send({ error: 'Invalid HypaV3 execution recipe' });
            return;
        }
        const execution = putGenerationWorkflowExecution(
            req.params.workflowId,
            'hypav3-selection',
            recipe,
        );
        if (!execution) {
            sendWorkflowNotFound(res);
            return;
        }
        scheduleHypaWorkflowExecution();
        res.send({ execution });
    });

    app.get('/api/generation/zodiacs/:workflowId/hypav3-execution', async (req, res) => {
        if (!await checkProxyAuth(req, res)) return;
        const execution = getGenerationWorkflowExecution(req.params.workflowId);
        if (!execution) {
            res.status(404).send({ error: 'HypaV3 workflow execution not found' });
            return;
        }
        res.send({ execution });
    });
}

export { installRevenantWorkflowRoutes };
