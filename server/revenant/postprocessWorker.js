import { POSTPROCESS_STEPS } from './postprocessSteps.js';
import { canExecuteServerProviderAction } from './providerActions.js';
import { resolveRevenantPostprocessRecipe } from './generation.js';

import {
    runRevenantOutputStage,
    runRevenantOutputTransform,
    runRevenantTriggerStage,
    runForegroundStage,
    stageRecipe,
} from './postprocessPipeline.js';

function createRevenantPostprocessWorker(options) {
    const { repository } = options;
    const {
        claimGenerationWorkflowStep,
        getGenerationWorkflow,
        getGenerationWorkflowInputChat,
        finishGenerationWorkflow,
        listReadyChatWorkflowJobs,
        updateGenerationWorkflowStep,
    } = repository;
    const {
        logger = console,
        transformOutput = runRevenantOutputTransform,
        runOutputStage = runRevenantOutputStage,
        runTriggerStage = runRevenantTriggerStage,
        onWorkflowUpdated = () => {},
        materializeGeneration = async () => {
            throw new Error('Revenant materializer is not configured');
        },
        executeImageAction,
        executeProviderAction,
    } = options;
    let timer = null;
    let running = false;
    let rerun = false;
    const notifiedWorkflowStates = new Map();

    function notifyActionableWorkflowState(workflowId) {
        const workflow = getGenerationWorkflow(workflowId);
        if (!workflow) return;
        const waitingStep = workflow.steps?.find(step => step.status === 'waiting_client');
        if (workflow.status === 'active' && !waitingStep) return;
        const signature = JSON.stringify([
            workflow.status,
            waitingStep?.key,
            waitingStep?.metadata?.action?.actionId,
        ]);
        if (notifiedWorkflowStates.get(workflowId) === signature) return;
        notifiedWorkflowStates.set(workflowId, signature);
        onWorkflowUpdated(workflow);
        if (workflow.status !== 'active') notifiedWorkflowStates.delete(workflowId);
    }

    function schedule(delayMs = 0) {
        if (running) {
            rerun = true;
            return;
        }
        if (timer) return;
        timer = setTimeout(() => {
            timer = null;
            void pump();
        }, Math.max(0, Number(delayMs) || 0));
    }

    function failStep(workflowId, key, error, metadata) {
        const message = error instanceof Error ? error.message : String(error);
        updateGenerationWorkflowStep(workflowId, key, {
            status: 'failed',
            metadata: { ...metadata, schemaVersion: 1, error: message },
        });
        finishGenerationWorkflow(workflowId, 'failed');
        logger.error(`[Revenant] ${key} failed for ${workflowId}:`, error);
    }

    function startServerAction(workflow, stepKey, metadata, action, chat, recipe) {
        const providerAction = typeof executeProviderAction === 'function'
            && canExecuteServerProviderAction(action);
        if (!providerAction && (action?.kind !== 'image.generate' || typeof executeImageAction !== 'function')) return false;
        updateGenerationWorkflowStep(workflow.workflowId, stepKey, {
            status: 'running',
            metadata: { ...metadata, schemaVersion: 1, action },
        });
        onWorkflowUpdated(getGenerationWorkflow(workflow.workflowId));
        const execution = providerAction
            ? executeProviderAction({ workflow, action, chat, recipe })
            : executeImageAction({ workflow, action });
        void execution
            .then(result => {
                const current = getGenerationWorkflow(workflow.workflowId);
                const latest = current?.steps?.find(step => step.key === stepKey);
                if (current?.status !== 'active'
                    || latest?.status !== 'running'
                    || latest.metadata?.action?.actionId !== action.actionId) return;
                updateGenerationWorkflowStep(workflow.workflowId, stepKey, {
                    status: 'pending',
                    metadata: {
                        ...latest.metadata,
                        schemaVersion: 1,
                        responses: {
                            ...(latest.metadata?.responses || {}),
                            [action.actionId]: providerAction ? result : result.reference,
                        },
                    },
                });
                onWorkflowUpdated(getGenerationWorkflow(workflow.workflowId));
                schedule();
            })
            .catch(error => {
                if (getGenerationWorkflow(workflow.workflowId)?.status !== 'active') return;
                failStep(workflow.workflowId, stepKey, error, metadata);
                notifyActionableWorkflowState(workflow.workflowId);
            });
        return true;
    }

    async function runStages(job, workflow, recipe, inputChat) {
        const { workflowId } = workflow;
        const getStep = key => workflow?.steps.find(step => step.key === key);
        for (const key of POSTPROCESS_STEPS) {
            const step = getStep(key);
            if (step?.status === 'completed') continue;
            if (step?.status !== 'pending' || !claimGenerationWorkflowStep(workflowId, key)) return;

            try {
                const { metadata } = step;
                const responses = metadata?.responses;
                let stage = recipe;
                let result;
                if (key === 'output.transform') {
                    result = await runOutputStage({
                        text: job.projection.content.trim(), recipe, job, responses, transformOutput,
                    });
                } else if (key === 'trigger.output') {
                    const { text, chat, mutations } = getStep('output.transform').metadata;
                    stage = stageRecipe(recipe, mutations);
                    result = await runTriggerStage({ recipe: stage, text, chat, responses });
                    if (result.status !== 'waiting_client' && result.errors?.length) {
                        throw new Error(result.errors.join('\n'));
                    }
                } else {
                    result = runForegroundStage(
                        recipe.database, getStep('output.transform').metadata, getStep('trigger.output').metadata, responses,
                    );
                }

                if (result.status === 'waiting_client'
                    && startServerAction(workflow, key, metadata, result.action, result.chat, stage)) return;
                updateGenerationWorkflowStep(workflowId, key, {
                    inputChat,
                    status: result.status,
                    metadata: { schemaVersion: 1, ...(responses ? { responses } : {}), ...result },
                });
            } catch (error) {
                failStep(workflowId, key, error);
                return;
            }
            workflow = getGenerationWorkflow(workflowId, true, inputChat);
            if (getStep(key)?.status !== 'completed') return;
        }
        return getStep('message.materialize');
    }

    async function pump() {
        if (running) {
            rerun = true;
            return;
        }
        running = true;
        let retry = false;
        try {
            for (const job of listReadyChatWorkflowJobs()) {
                const { workflowId } = job;
                const inputChat = getGenerationWorkflowInputChat(workflowId);
                const workflow = getGenerationWorkflow(workflowId, true, inputChat);
                if (workflow?.context?.kind !== 'chat-generation') continue;
                const recipe = resolveRevenantPostprocessRecipe(workflow.context, inputChat);
                if (!recipe) {
                    finishGenerationWorkflow(workflowId, 'failed');
                    logger.error(`[Revenant] Invalid postprocess context for ${workflowId}`);
                    notifyActionableWorkflowState(workflowId);
                    continue;
                }
                const materializeStep = await runStages(job, workflow, recipe, inputChat);
                if (materializeStep?.status !== 'pending') {
                    if (materializeStep?.status === 'completed') finishGenerationWorkflow(workflowId, 'completed');
                    notifyActionableWorkflowState(workflowId);
                    continue;
                }
                if (!claimGenerationWorkflowStep(workflowId, 'message.materialize')) continue;
                try {
                    await materializeGeneration(job.jobId, inputChat);
                    finishGenerationWorkflow(workflowId, 'completed');
                }
                catch (error) {
                    const conflict = error?.status === 409 && error.action?.kind === 'ui.resolve-conflict';
                    const cancelled = error?.status === 409 && error.cancelled === true;
                    const metadata = {
                        schemaVersion: 1,
                        ...(materializeStep.metadata?.responses
                            ? { responses: materializeStep.metadata.responses } : {}),
                    };
                    let status = 'pending';
                    if (conflict) {
                        status = 'waiting_client';
                        metadata.action = error.action;
                    } else if (cancelled) {
                        status = 'failed';
                        metadata.cancelled = true;
                    } else {
                        metadata.error = error instanceof Error ? error.message : String(error);
                        retry = true;
                        logger.error(`[Revenant] Materialization failed for ${workflowId}:`, error);
                    }
                    updateGenerationWorkflowStep(workflowId, 'message.materialize', {
                        status, metadata,
                    });
                    if (cancelled) finishGenerationWorkflow(workflowId, 'failed');
                }
                notifyActionableWorkflowState(workflowId);
            }
        }
        catch (error) {
            retry = true;
            logger.error('[Revenant] Failed to pump postprocess workflows:', error);
        }
        finally {
            running = false;
            if (rerun || retry) {
                rerun = false;
                schedule(retry ? 1000 : 0);
            }
        }
    }

    return { pump, schedule };
}

export { createRevenantPostprocessWorker };
