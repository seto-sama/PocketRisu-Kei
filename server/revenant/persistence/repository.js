import { CHAT_SNAPSHOT_STEPS, POSTPROCESS_STEPS, UI_EFFECTS_ACTION } from '../postprocessSteps.js';
import { valuesEqual } from '../../../shared/guardedDelta.mjs';
import { encodeChunk, decodeChunk, CODEC_ZSTD } from '../../chunkStore.js';
import { isUniqueConstraintError, withTransaction } from '../../sqlite.js';
import { encodeGenerationRequest, decodeGenerationRequest } from '../protocol.js';
import { generationJournalStore } from '../generationJournal.js';
import { db } from './connection.js';
import {
    REVENANT_CAPACITY,
    createWorkflowCapacityError,
} from '../capacity.js';

const GENERATION_RETENTION_MS = 24 * 60 * 60 * 1000;
const CLIENT_ACTION_LEASE_MS = 5 * 60 * 1000;

const sql = db.createTagStore();
const jsonOrNull = value => (value ? JSON.stringify(value) : null);

// SQLite keeps legacy and incompressible JSON as TEXT. Only Zstd frames use BLOB.
function encodeSnapshot(value) {
    const json = JSON.stringify(value);
    const { data, codec } = encodeChunk(Buffer.from(json));
    return codec === CODEC_ZSTD ? data : json;
}

function decodeSnapshot(value) {
    return JSON.parse(typeof value === 'string'
        ? value
        : decodeChunk({ data: value, codec: CODEC_ZSTD }).toString('utf8'));
}

// Restart recovery patches unfinished steps with SQLite JSON functions.
function hasCompletedChat(step) {
    return step.status === 'completed' && step.metadata?.chat;
}

function encodeStepMetadata(step) {
    if (!hasCompletedChat(step)) return jsonOrNull(step.metadata);
    const { chat } = step.metadata;
    const base = step.inputChat;
    if (!base?.id || base.id !== chat.id || !Array.isArray(base.message) || !Array.isArray(chat.message)) {
        return encodeSnapshot(step.metadata);
    }

    // Every checkpoint refers directly to the immutable input, never to a discarded earlier step.
    const edits = [];
    for (let i = 0; i < chat.message.length; i++) {
        if (i >= base.message.length || !valuesEqual(base.message[i], chat.message[i])) {
            edits.push([i, chat.message[i]]);
        }
    }
    if (edits.length === chat.message.length) return encodeSnapshot(step.metadata);
    const message = { inputLength: base.message.length, length: chat.message.length, edits };
    return encodeSnapshot({ ...step.metadata, chat: { ...chat, message } });
}

function restoreMessages(base, chatId, delta) {
    if (!base?.id || base.id !== chatId || base.message.length !== delta.inputLength) {
        throw new Error('Missing or mismatched workflow checkpoint input');
    }
    const messages = base.message.slice(0, delta.length);
    for (const [index, value] of delta.edits) {
        if (!Number.isSafeInteger(index) || index < 0 || index > messages.length) {
            throw new Error('Invalid workflow checkpoint edit');
        }
        messages[index] = value;
    }
    if (messages.length !== delta.length) throw new Error('Invalid workflow checkpoint length');
    return messages;
}

function decodeStepMetadata(row, inputChat) {
    const metadata = decodeSnapshot(row.metadata);
    const chat = metadata?.chat;
    const delta = chat?.message;
    if (!Array.isArray(delta?.edits)) return metadata;

    // Workflow summaries drop the chat, so only read the input when a stage needs messages.
    let messages;
    metadata.chat = {
        ...chat,
        get message() {
            return messages ??= restoreMessages(
                inputChat ?? getGenerationWorkflowInputChat(row.zodiac_id), chat.id, delta,
            );
        },
    };
    return metadata;
}

const getJobRow = jobId => sql.get`SELECT * FROM kometes WHERE komet_id = ${jobId}`;
const allJobIds = () => sql.all`SELECT komet_id, zodiac_id FROM kometes`;
const setRawBytes = (rawBytes, jobId) => sql.run`UPDATE kometes SET raw_bytes = ${rawBytes} WHERE komet_id = ${jobId}`;
const getWorkflowRow = workflowId => sql.get`SELECT * FROM zodiacs WHERE zodiac_id = ${workflowId}`;
const getActiveWorkflowRow = (characterId, roomId) => sql.get`
    SELECT * FROM zodiacs
    WHERE character_id = ${characterId} AND room_id = ${roomId} AND status = 'active'
    LIMIT 1
`;
const getWorkflowStepRow = (workflowId, stepKey) => sql.get`
    SELECT * FROM zodiac_steps WHERE zodiac_id = ${workflowId} AND step_key = ${stepKey}
`;
const getStepExecutionRow = executionId => sql.get`
    SELECT * FROM zodiac_step_executions WHERE execution_id = ${executionId}
`;
const updateStepExecution = (status, now, executionId) => sql.run`
    UPDATE zodiac_step_executions
    SET status = ${status},
        completed_at = CASE
            WHEN ${status} IN ('completed', 'skipped', 'failed') THEN ${now}
            ELSE NULL
        END,
        updated_at = ${now}
    WHERE execution_id = ${executionId}
`;
const updateWorkflowStep = (status, metadata, now, workflowId, stepKey) => sql.run`
    UPDATE zodiac_steps
    SET status = ${status}, metadata = COALESCE(${metadata}, metadata),
        started_at = CASE
            WHEN ${status} IN ('running', 'waiting_client', 'waiting_job') THEN COALESCE(started_at, ${now})
            ELSE started_at
        END,
        completed_at = CASE
            WHEN ${status} IN ('completed', 'skipped', 'failed') THEN ${now}
            ELSE NULL
        END,
        updated_at = ${now}
    WHERE zodiac_id = ${workflowId} AND step_key = ${stepKey}
`;
const touchWorkflow = (now, workflowId) => sql.run`
    UPDATE zodiacs SET updated_at = ${now} WHERE zodiac_id = ${workflowId} AND status = 'active'
`;
const finishWorkflow = (status, now, workflowId) => sql.run`
    UPDATE zodiacs
    SET status = ${status}, completed_at = ${now}, updated_at = ${now}
    WHERE zodiac_id = ${workflowId} AND status = 'active'
`;
const getWorkflowExecutionRow = workflowId => sql.get`
    SELECT * FROM zodiac_executions WHERE zodiac_id = ${workflowId}
`;

// The append-only journal is authoritative; reconcile its length after a crash between append and update.
withTransaction(db, () => {
    for (const row of allJobIds()) {
        setRawBytes(generationJournalStore.size(row.zodiac_id, row.komet_id), row.komet_id);
    }
});

function rowToWorkflowStep(row, inputChat) {
    // Status checks and step claims shouldn't inflate a whole chat checkpoint.
    let metadata;
    return {
        key: row.step_key,
        order: row.step_order,
        kind: row.kind,
        recoveryPolicy: row.recovery_policy,
        status: row.status,
        get metadata() {
            if (row.metadata) {
                metadata = decodeStepMetadata(row, inputChat);
                row.metadata = null;
            }
            return metadata;
        },
        startedAt: row.started_at || undefined,
        completedAt: row.completed_at || undefined,
        updatedAt: row.updated_at,
        executions: sql.all`
            SELECT * FROM zodiac_step_executions
            WHERE zodiac_id = ${row.zodiac_id} AND step_key = ${row.step_key}
            ORDER BY attempt ASC
        `
            .map(rowToStepExecution),
    };
}

function rowToStepExecution(row) {
    return {
        executionId: row.execution_id,
        workflowId: row.zodiac_id,
        stepKey: row.step_key,
        attempt: row.attempt,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at || undefined,
    };
}

function rowToWorkflow(row, includeSteps = true, inputChat = undefined) {
    if (!row) return null;
    return {
        workflowId: row.zodiac_id,
        characterId: row.character_id,
        roomId: row.room_id,
        planVersion: row.plan_version,
        context: row.context ? JSON.parse(row.context) : undefined,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at || undefined,
        ...(includeSteps
            ? { steps: sql.all`
                SELECT * FROM zodiac_steps
                WHERE zodiac_id = ${row.zodiac_id}
                ORDER BY step_order ASC
            `.map(step => rowToWorkflowStep(step, inputChat)) }
            : {}),
    };
}

function getGenerationWorkflowInputChat(workflowId) {
    const snapshot = sql.get`
        SELECT input_chat FROM hesperides WHERE zodiac_id = ${workflowId}
    `;
    return snapshot?.input_chat ? decodeSnapshot(snapshot.input_chat) : undefined;
}

function getGenerationWorkflow(workflowId, includeSteps = true, inputChat = undefined) {
    return rowToWorkflow(getWorkflowRow(workflowId), includeSteps, inputChat);
}

function getActiveGenerationWorkflow(characterId, roomId, includeSteps = true) {
    return rowToWorkflow(
        getActiveWorkflowRow(characterId, roomId),
        includeSteps,
    );
}

function listActiveGenerationWorkflows() {
    return sql.all`SELECT * FROM zodiacs WHERE status = 'active'`.map(row => rowToWorkflow(row, false));
}

function listReadyChatWorkflowJobs(limit = 20) {
    return sql.all`
        SELECT komet_id
        FROM kometes
        WHERE zodiac_id IN (
            SELECT zodiac_id FROM zodiacs
            WHERE status = 'active' AND context IS NOT NULL
        )
          AND komet_type = 'model'
          AND zodiac_step_key = 'model.main'
          AND status = 'generated'
          AND normalized_projection IS NOT NULL
          AND COALESCE(json_extract(normalized_projection, '$.awaitingProviderResult'), 0) <> 1
          AND materialized_at IS NULL
        ORDER BY completed_at ASC, created_at ASC
        LIMIT ${Math.max(1, Math.min(100, Number(limit) || 20))}
    `
        .map(row => getGenerationJob(row.komet_id, false));
}

function claimGenerationWorkflowStep(workflowId, stepKey) {
    const now = Date.now();
    return sql.run`
        UPDATE zodiac_steps
        SET status = 'running', started_at = COALESCE(started_at, ${now}), updated_at = ${now}
        WHERE zodiac_id = ${workflowId} AND step_key = ${stepKey} AND status = 'pending'
          AND EXISTS (
              SELECT 1 FROM zodiacs
              WHERE zodiac_id = ${workflowId} AND status = 'active'
          )
    `.changes === 1;
}

function parseStepMetadata(row) {
    return row?.metadata ? decodeSnapshot(row.metadata) : {};
}

function claimGenerationWorkflowClientAction(
    workflowId,
    stepKey,
    actionId,
    clientId,
    leaseMs = CLIENT_ACTION_LEASE_MS,
    isClientConnected,
) {
    return withTransaction(db, () => {
        const workflow = getWorkflowRow(workflowId);
        const row = getWorkflowStepRow(workflowId, stepKey);
        if (!workflow || workflow.status !== 'active' || row?.status !== 'waiting_client') return null;
        const metadata = parseStepMetadata(row);
        if (metadata.action?.actionId !== actionId) return null;
        const now = Date.now();
        const current = metadata.clientClaim;
        // Page-scoped client ids vanish on refresh, so a disconnected owner must not hold the lease.
        const currentOwnerConnected = typeof isClientConnected === 'function'
            ? isClientConnected(String(current?.clientId || ''))
            : true;
        if (
            current?.clientId
            && current.clientId !== clientId
            && Number(current.expiresAt) > now
            && currentOwnerConnected
        ) {
            return { busy: true, action: metadata.action, claim: current };
        }
        const claim = {
            clientId,
            claimedAt: now,
            expiresAt: now + Math.max(1000, Number(leaseMs) || CLIENT_ACTION_LEASE_MS),
        };
        metadata.clientClaim = claim;
        updateWorkflowStep('waiting_client', JSON.stringify(metadata), now, workflowId, stepKey);
        touchWorkflow(now, workflowId);
        return { busy: false, action: metadata.action, claim };
    });
}

function hasGenerationWorkflowClientActionClaim(
    workflowId,
    stepKey,
    actionId,
    clientId,
) {
    const workflow = getWorkflowRow(workflowId);
    const row = getWorkflowStepRow(workflowId, stepKey);
    if (!workflow || workflow.status !== 'active' || row?.status !== 'waiting_client') return false;
    const metadata = parseStepMetadata(row);
    return metadata.action?.actionId === actionId
        && metadata.clientClaim?.clientId === clientId;
}

function resolveGenerationWorkflowClientAction(
    workflowId,
    stepKey,
    actionId,
    clientId,
    response,
) {
    return withTransaction(db, () => {
        const workflow = getWorkflowRow(workflowId);
        const row = getWorkflowStepRow(workflowId, stepKey);
        if (!workflow || workflow.status !== 'active' || !row) return null;
        const metadata = parseStepMetadata(row);
        if (Object.prototype.hasOwnProperty.call(metadata.responses || {}, actionId)) {
            return { alreadyResolved: true };
        }
        if (row.status !== 'waiting_client' || metadata.action?.actionId !== actionId) return null;
        const now = Date.now();
        const claim = metadata.clientClaim;
        if (!claim?.clientId || claim.clientId !== clientId) {
            return { staleClaim: true, action: metadata.action, claim };
        }
        const responses = { ...(metadata.responses || {}), [actionId]: structuredClone(response) };
        const nextMetadata = { schemaVersion: 1, responses };
        updateWorkflowStep('pending', JSON.stringify(nextMetadata), now, workflowId, stepKey);
        touchWorkflow(now, workflowId);
        return { alreadyResolved: false };
    });
}

function consumeGenerationWorkflowClientActionJobs(workflowId, actionId) {
    const stepKey = `client-action:${actionId}`.slice(0, 128);
    let consumed = 0;
    for (const job of listGenerationWorkflowJobs(workflowId)) {
        if (
            job.workflowStepKey === stepKey
            && !['queued', 'generating'].includes(job.status)
            && !job.materializedAt
            && markGenerationMaterialized(job.jobId)
        ) consumed += 1;
    }
    return consumed;
}

function createGenerationWorkflow(input) {
    const now = Date.now();
    const { context, inputChat } = input;
    let activeWorkflowId;
    try {
        withTransaction(db, () => {
            const activeWorkflow = getActiveWorkflowRow(input.characterId, input.roomId);
            if (activeWorkflow) {
                activeWorkflowId = activeWorkflow.zodiac_id;
                return;
            }
            const activeCount = Number(sql.get`
                SELECT COUNT(*) AS count FROM zodiacs WHERE status = 'active'
            `?.count) || 0;
            if (activeCount >= REVENANT_CAPACITY.maxActiveWorkflows) {
                throw createWorkflowCapacityError();
            }
            sql.run`
                INSERT INTO zodiacs (
                    zodiac_id, character_id, room_id,
                    plan_version, context, status, created_at, updated_at
                ) VALUES (
                    ${input.workflowId}, ${input.characterId}, ${input.roomId},
                    1, ${jsonOrNull(context)}, 'active', ${now}, ${now}
                )
            `;
            if (inputChat) {
                sql.run`
                    INSERT INTO hesperides (zodiac_id, input_chat)
                    VALUES (${input.workflowId}, ${encodeSnapshot(inputChat)})
                `;
            }
            for (const step of input.plan) {
                sql.run`
                    INSERT INTO zodiac_steps (
                        zodiac_id, step_key, step_order, kind, recovery_policy,
                        status, metadata, started_at, completed_at, updated_at
                    ) VALUES (
                        ${input.workflowId}, ${step.key}, ${step.order}, ${step.kind}, ${step.recoveryPolicy},
                        ${step.status}, ${encodeStepMetadata(step)},
                        CASE WHEN ${step.status} = 'completed' THEN ${now} ELSE NULL END,
                        CASE WHEN ${step.status} IN ('completed', 'skipped') THEN ${now} ELSE NULL END,
                        ${now}
                    )
                `;
            }
        });
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            return {
                busy: true,
                workflow: getActiveGenerationWorkflow(input.characterId, input.roomId),
            };
        }
        throw error;
    }
    if (activeWorkflowId) {
        return {
            busy: true,
            workflow: getGenerationWorkflow(activeWorkflowId),
        };
    }
    return { busy: false, workflow: getGenerationWorkflow(input.workflowId) };
}

function updateGenerationWorkflowStep(
    workflowId,
    stepKey,
    update,
    dynamic = undefined,
) {
    const workflow = getWorkflowRow(workflowId);
    if (!workflow || workflow.status !== 'active') return false;
    const now = Date.now();
    withTransaction(db, () => {
        if (!getWorkflowStepRow(workflowId, stepKey)) {
            if (!dynamic) throw new Error(`Unknown generation workflow step: ${stepKey}`);
            const terminal = ['completed', 'skipped', 'failed'].includes(update.status);
            const startedAt = ['running', 'waiting_client', 'waiting_job'].includes(update.status) ? now : null;
            sql.run`
                INSERT INTO zodiac_steps (
                    zodiac_id, step_key, step_order, kind, recovery_policy,
                    status, metadata, started_at, completed_at, updated_at
                )
                SELECT ${workflowId}, ${stepKey}, COALESCE(MAX(step_order), -1) + 1, ${dynamic.kind}, ${dynamic.recoveryPolicy},
                    ${update.status}, ${encodeStepMetadata(update)}, ${startedAt}, ${terminal ? now : null}, ${now}
                FROM zodiac_steps WHERE zodiac_id = ${workflowId}
            `;
        } else {
            updateWorkflowStep(update.status, encodeStepMetadata(update), now, workflowId, stepKey);
        }
        const index = POSTPROCESS_STEPS.indexOf(stepKey);
        if (index > 0 && hasCompletedChat(update)) discardStepChat(workflowId, POSTPROCESS_STEPS[index - 1]);
        touchWorkflow(now, workflowId);
    });
    return true;
}

function discardStepChat(workflowId, stepKey) {
    const metadata = parseStepMetadata(getWorkflowStepRow(workflowId, stepKey));
    const payload = metadata.action?.payload;
    const response = metadata.responses?.[UI_EFFECTS_ACTION];
    if (!metadata.chat && !payload?.chat && !response?.chat) return;
    delete metadata.chat;
    delete payload?.chat;
    delete response?.chat;
    sql.run`
        UPDATE zodiac_steps SET metadata = ${JSON.stringify(metadata)}
        WHERE zodiac_id = ${workflowId} AND step_key = ${stepKey}
    `;
}

function releaseWorkflowSnapshots(workflowId) {
    sql.run`DELETE FROM hesperides WHERE zodiac_id = ${workflowId}`;
    for (const key of CHAT_SNAPSHOT_STEPS) discardStepChat(workflowId, key);
}

function releaseCancelledSnapshots(workflowId) {
    const pending = sql.get`
        SELECT 1 FROM kometes WHERE zodiac_id = ${workflowId}
          AND komet_type = 'model' AND materialized_at IS NULL LIMIT 1
    `;
    if (!pending) releaseWorkflowSnapshots(workflowId);
}

function finishGenerationWorkflow(workflowId, status) {
    const now = Date.now();
    return withTransaction(db, () => {
        if (!finishWorkflow(status, now, workflowId).changes) return false;
        if (status === 'completed') releaseWorkflowSnapshots(workflowId);
        sql.run`
            UPDATE zodiac_executions
            SET status = 'failed', recipe = '{}', error = 'workflow_completed',
                completed_at = ${now}, updated_at = ${now}
            WHERE zodiac_id = ${workflowId} AND status = 'queued'
        `;
        return true;
    });
}

function cancelGenerationWorkflow(workflowId, terminalStatus = 'cancelled') {
    if (!['cancelled', 'failed'].includes(terminalStatus)) {
        throw new Error(`Invalid workflow cancellation status: ${terminalStatus}`);
    }
    const workflow = getWorkflowRow(workflowId);
    if (!workflow || workflow.status !== 'active') {
        return { changed: false, jobs: [] };
    }
    const jobs = sql.all`
        SELECT komet_id, status FROM kometes
        WHERE zodiac_id = ${workflowId} AND status IN ('queued', 'generating')
    `.map(row => ({
        jobId: row.komet_id,
        status: row.status,
    }));
    const now = Date.now();
    const finishReason = terminalStatus === 'cancelled'
        ? 'workflow_cancelled'
        : 'workflow_failed';
    withTransaction(db, () => {
        finishWorkflow(terminalStatus, now, workflowId);
        // Cancellation keeps the model journal until the materializer commits its partial output.
        if (terminalStatus === 'cancelled') {
            sql.run`
                UPDATE kometes
                SET materialized_at = COALESCE(materialized_at, ${now})
                WHERE zodiac_id = ${workflowId} AND komet_type <> 'model'
            `;
        } else {
            sql.run`
                UPDATE kometes
                SET materialized_at = COALESCE(materialized_at, ${now})
                WHERE zodiac_id = ${workflowId}
            `;
        }
        sql.run`
            UPDATE kometes
            SET status = 'cancelled', finish_reason = ${finishReason}, error = NULL,
                request_spec = NULL,
                completed_at = ${now}, updated_at = ${now}
            WHERE zodiac_id = ${workflowId} AND status IN ('queued', 'generating')
        `;
        sql.run`
            UPDATE zodiac_executions
            SET status = 'failed', recipe = '{}', error = ${finishReason},
                completed_at = ${now}, updated_at = ${now}
            WHERE zodiac_id = ${workflowId} AND status IN ('queued', 'running')
        `;
        sql.run`
            UPDATE zodiac_steps
            SET status = 'failed', completed_at = ${now}, updated_at = ${now}
            WHERE zodiac_id = ${workflowId}
              AND status NOT IN ('completed', 'skipped', 'failed')
        `;
        sql.run`
            UPDATE zodiac_step_executions
            SET status = 'failed', completed_at = ${now}, updated_at = ${now}
            WHERE zodiac_id = ${workflowId}
              AND status NOT IN ('completed', 'skipped', 'failed')
        `;
        if (terminalStatus === 'cancelled') releaseCancelledSnapshots(workflowId);
    });
    return { changed: true, jobs };
}

function rowToWorkflowExecution(row, includeRecipe = false) {
    if (!row) return null;
    return {
        workflowId: row.zodiac_id,
        kind: row.execution_kind,
        status: row.status,
        ...(includeRecipe ? { recipe: JSON.parse(row.recipe) } : {}),
        result: row.result ? JSON.parse(row.result) : undefined,
        error: row.error || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at || undefined,
    };
}

function putGenerationWorkflowExecution(workflowId, kind, recipe) {
    const workflow = getWorkflowRow(workflowId);
    if (!workflow || workflow.status !== 'active') return null;
    const now = Date.now();
    sql.run`
        INSERT INTO zodiac_executions (
            zodiac_id, execution_kind, status, recipe, created_at, updated_at
        ) VALUES (${workflowId}, ${kind}, 'queued', ${JSON.stringify(recipe)}, ${now}, ${now})
        ON CONFLICT(zodiac_id) DO NOTHING
    `;
    return rowToWorkflowExecution(getWorkflowExecutionRow(workflowId));
}

function getGenerationWorkflowExecution(workflowId, includeRecipe = false) {
    return rowToWorkflowExecution(getWorkflowExecutionRow(workflowId), includeRecipe);
}

function listQueuedGenerationWorkflowExecutions(limit = 20) {
    return sql.all`
        SELECT * FROM zodiac_executions
        WHERE execution_kind = 'hypav3-selection' AND status = 'queued'
        ORDER BY created_at ASC LIMIT ${Math.max(1, Math.min(100, Number(limit) || 20))}
    `
        .map(row => rowToWorkflowExecution(row, true));
}

function claimGenerationWorkflowExecution(workflowId) {
    const now = Date.now();
    if (sql.run`
        UPDATE zodiac_executions
        SET status = 'running', updated_at = ${now}
        WHERE zodiac_id = ${workflowId} AND status = 'queued'
    `.changes !== 1) return null;
    return getGenerationWorkflowExecution(workflowId, true);
}

function finishGenerationWorkflowExecution(workflowId, status, result, error) {
    const now = Date.now();
    return sql.run`
        UPDATE zodiac_executions
        SET status = ${status}, result = ${jsonOrNull(result)}, error = ${error || null},
            recipe = '{}', completed_at = ${now}, updated_at = ${now}
        WHERE zodiac_id = ${workflowId} AND status IN ('queued', 'running')
    `.changes === 1;
}

function listGenerationWorkflowJobs(workflowId) {
    return sql.all`
        SELECT * FROM kometes WHERE zodiac_id = ${workflowId} ORDER BY created_at ASC
    `.map(row => rowToJob(row, false));
}

function acknowledgeTerminalGenerationJobsForRoom(characterId, roomId) {
    const now = Date.now();
    return sql.run`
        UPDATE kometes
        SET materialized_at = COALESCE(materialized_at, ${now}), updated_at = ${now}
        WHERE character_id = ${characterId} AND room_id = ${roomId}
          AND komet_type = 'model' AND materialized_at IS NULL
          AND zodiac_id IN (
              SELECT zodiac_id FROM zodiacs
              WHERE character_id = ${characterId} AND room_id = ${roomId}
                AND status IN ('cancelled', 'failed')
          )
    `.changes;
}

function ensureGenerationStepExecution(input, status) {
    if (!input.workflowId) return undefined;
    const existing = getStepExecutionRow(input.stepExecutionId);
    if (existing) {
        if (
            existing.zodiac_id !== input.workflowId
            || existing.step_key !== input.workflowStepKey
        ) {
            const error = new Error('Step execution belongs to a different workflow step');
            error.httpStatus = 409;
            throw error;
        }
        updateStepExecution(status, Date.now(), input.stepExecutionId);
        return rowToStepExecution(getStepExecutionRow(input.stepExecutionId));
    }
    const now = Date.now();
    sql.run`
        INSERT INTO zodiac_step_executions (
            execution_id, zodiac_id, step_key, attempt, status,
            created_at, updated_at
        )
        SELECT ${input.stepExecutionId}, ${input.workflowId}, ${input.workflowStepKey},
            COALESCE(MAX(attempt), 0) + 1, ${status}, ${now}, ${now}
        FROM zodiac_step_executions
        WHERE zodiac_id = ${input.workflowId} AND step_key = ${input.workflowStepKey}
    `;
    return rowToStepExecution(getStepExecutionRow(input.stepExecutionId));
}

function linkGenerationJobToWorkflow(input) {
    if (!input.workflowId) return;
    const workflow = getWorkflowRow(input.workflowId);
    const context = workflow?.context ? JSON.parse(workflow.context) : undefined;
    const target = context?.kind === 'llm-request' ? context.target
        : { characterId: workflow?.character_id, roomId: workflow?.room_id };
    if (
        !workflow
        || workflow.status !== 'active'
        || target.characterId !== input.characterId
        || target.roomId !== input.roomId
    ) {
        const error = new Error('Generation workflow is not active for this room');
        error.httpStatus = 409;
        throw error;
    }
    ensureGenerationStepExecution(input, 'waiting_job');
    updateGenerationWorkflowStep(
        input.workflowId,
        input.workflowStepKey,
        { status: 'waiting_job' },
        {
            kind: input.jobType === 'model' ? 'model.main' : `job.${input.jobType}`,
            recoveryPolicy: 'replay_output',
        },
    );
}

function updateGenerationJobWorkflowStep(jobId, status) {
    const row = getJobRow(jobId);
    if (!row?.zodiac_id || !row.zodiac_step_key) return;
    if (row.step_execution_id) {
        ensureGenerationStepExecution({
            workflowId: row.zodiac_id,
            workflowStepKey: row.zodiac_step_key,
            stepExecutionId: row.step_execution_id,
        }, status);
    }
    updateGenerationWorkflowStep(
        row.zodiac_id,
        row.zodiac_step_key,
        { status },
        {
            kind: row.komet_type === 'model' ? 'model.main' : `job.${row.komet_type}`,
            recoveryPolicy: 'replay_output',
        },
    );
}

function rowToJob(row, includeRaw = true) {
    if (!row) return null;
    const rawResponse = includeRaw
        ? generationJournalStore.readAll(row.zodiac_id, row.komet_id)
        : undefined;
    const rawBytes = rawResponse?.length ?? Math.max(0, Number(row.raw_bytes) || 0);
    return {
        jobId: row.komet_id,
        chatId: row.chat_id,
        jobType: row.komet_type,
        characterId: row.character_id,
        roomId: row.room_id,
        generationInfo: row.generation_info ? JSON.parse(row.generation_info) : undefined,
        promptInfo: row.prompt_info ? JSON.parse(row.prompt_info) : undefined,
        rerollSnapshot: row.reroll_snapshot ? JSON.parse(row.reroll_snapshot) : undefined,
        operationContext: row.operation_context ? JSON.parse(row.operation_context) : undefined,
        workflowId: row.zodiac_id || undefined,
        workflowStepKey: row.zodiac_step_key || undefined,
        workflowStepExecutionId: row.step_execution_id || undefined,
        adapterKind: row.adapter_kind || undefined,
        responseDecoder: row.response_decoder ? JSON.parse(row.response_decoder) : undefined,
        status: row.status,
        responseStatus: row.response_status,
        responseHeaders: row.response_headers ? JSON.parse(row.response_headers) : {},
        ...(includeRaw
            ? { rawResponse, rawBytes }
            : { rawBytes }),
        projection: row.normalized_projection ? JSON.parse(row.normalized_projection) : undefined,
        projectionError: row.projection_error || undefined,
        projectedAt: row.projected_at || undefined,
        finishReason: row.finish_reason,
        error: row.error,
        dispatchedAt: row.dispatched_at || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at,
        materializedAt: row.materialized_at,
    };
}


function createSingleGenerationJob(input) {
    return withTransaction(db, () => {
        const workflowId = `request.${input.jobId}`;
        const result = createGenerationWorkflow({
            workflowId, characterId: input.characterId || 'requests', roomId: workflowId,
            context: { schemaVersion: 1, kind: 'llm-request', target: {
                characterId: input.characterId, roomId: input.roomId,
            } },
            plan: [{ key: 'request.llm', kind: 'provider', order: 0,
                recoveryPolicy: 'replay_output', status: 'pending' }],
        });
        if (result.busy) throw new Error('Request workflow already exists');
        return createGenerationJob({ ...input, workflowId,
            workflowStepKey: 'request.llm', stepExecutionId: input.jobId });
    });
}

function createGenerationJob(input) {
    const now = Date.now();
    const activeWorkflow = input.characterId && input.roomId
        ? getActiveWorkflowRow(input.characterId, input.roomId)
        : null;
    if (activeWorkflow && activeWorkflow.zodiac_id !== input.workflowId
        && getGenerationWorkflow(input.workflowId, false)?.context?.kind !== 'llm-request') {
        const error = new Error('A generation workflow is already active for this room');
        error.httpStatus = 409;
        error.workflowId = activeWorkflow.zodiac_id;
        throw error;
    }
    if (input.workflowId && (!input.workflowStepKey || !input.stepExecutionId)) {
        const error = new Error('workflowStepKey and stepExecutionId are required when workflowId is set');
        error.httpStatus = 400;
        throw error;
    }
    generationJournalStore.create(input.workflowId || null, input.jobId);
    try {
        withTransaction(db, () => {
            const pendingProviderRound =
                (input.jobType || 'model') === 'model'
                && input.workflowStepKey === 'model.main'
                && input.workflowId
                && input.stepExecutionId
                ? sql.get`
                    SELECT adapter_kind
                    FROM kometes AS jobs
                    WHERE zodiac_id = ${input.workflowId}
                      AND zodiac_step_key = ${input.workflowStepKey}
                      AND step_execution_id = ${input.stepExecutionId}
                      AND komet_type = 'model'
                      AND status = 'generated'
                      AND materialized_at IS NULL
                      AND json_extract(normalized_projection, '$.source') = 'server'
                      AND json_extract(normalized_projection, '$.awaitingProviderResult') = 1
                      AND EXISTS (
                          SELECT 1 FROM zodiacs AS workflows
                          WHERE workflows.zodiac_id = jobs.zodiac_id
                            AND workflows.status = 'active'
                            AND json_extract(workflows.context, '$.kind') = 'chat-generation'
                      )
                    ORDER BY rowid DESC
                    LIMIT 1
                `
                : undefined;
            const adapterKind = typeof input.adapterKind === 'string' ? input.adapterKind.slice(0, 64) : null;
            const requestSpec = input.requestSpec
                ? Buffer.from(encodeGenerationRequest(input.requestSpec).buffer)
                : null;
            const normalizedProjection = pendingProviderRound
                ? JSON.stringify({
                    schemaVersion: 1,
                    source: 'server',
                    adapterKind: adapterKind ?? (pendingProviderRound.adapter_kind || 'openai-compatible'),
                    content: '',
                    awaitingProviderResult: true,
                })
                : null;
            sql.run`
                INSERT INTO kometes (
                    komet_id, chat_id, komet_type, character_id, room_id,
                    generation_info, prompt_info, reroll_snapshot,
                    operation_context, zodiac_id, zodiac_step_key, step_execution_id,
                    adapter_kind, response_decoder,
                    dispatch_group, dispatch_max_concurrent,
                    request_spec,
                    normalized_projection,
                    status, created_at, updated_at
                ) VALUES (
                    ${input.jobId}, ${input.chatId || null}, ${input.jobType || 'model'},
                    ${input.characterId || null}, ${input.roomId || null},
                    ${jsonOrNull(input.generationInfo)}, ${jsonOrNull(input.promptInfo)}, ${jsonOrNull(input.rerollSnapshot)},
                    ${jsonOrNull(input.operationContext)}, ${input.workflowId || null},
                    ${input.workflowStepKey || null}, ${input.stepExecutionId || null},
                    ${adapterKind}, ${jsonOrNull(input.responseDecoder)},
                    ${input.dispatchGroup || null}, ${input.dispatchMaxConcurrent || null},
                    ${requestSpec},
                    ${normalizedProjection},
                    'queued', ${now}, ${now}
                )
            `;
            linkGenerationJobToWorkflow(input);
            if (input.workflowId && input.workflowStepKey) {
                // Tool loops can run several provider rounds per execution; the step keeps only the latest job.
                sql.run`
                    UPDATE kometes
                    SET materialized_at = COALESCE(materialized_at, ${now}), updated_at = ${now}
                    WHERE zodiac_id = ${input.workflowId}
                      AND zodiac_step_key = ${input.workflowStepKey}
                      AND komet_id <> ${input.jobId}
                      AND status NOT IN ('queued', 'generating')
                `;
            }
        });
    } catch (error) {
        generationJournalStore.remove(input.workflowId || null, input.jobId);
        throw error;
    }
    return getGenerationJob(input.jobId);
}

function getGenerationJob(jobId, includeRaw = true) {
    return rowToJob(getJobRow(jobId), includeRaw);
}

function setGenerationJobGenerating(jobId) {
    const now = Date.now();
    sql.run`
        UPDATE kometes
        SET status = 'generating', dispatched_at = COALESCE(dispatched_at, ${now}), updated_at = ${now}
        WHERE komet_id = ${jobId} AND status = 'queued'
    `;
    updateGenerationJobWorkflowStep(jobId, 'waiting_job');
}

function listQueuedGenerationDispatches(limit = 500) {
    const normalized = Math.max(1, Math.min(1000, Number(limit) || 500));
    return sql.all`
        SELECT *
        FROM kometes
        WHERE status = 'queued' AND request_spec IS NOT NULL
        ORDER BY created_at ASC
        LIMIT ${normalized}
    `.map(row => ({
        job: rowToJob(row, false),
        dispatchGroup: row.dispatch_group,
        maxConcurrent: Math.max(1, Number(row.dispatch_max_concurrent) || 1),
        requestSpec: decodeGenerationRequest(row.request_spec),
    }));
}

function getGenerationDispatchState(dispatchGroup) {
    const row = sql.get`
        SELECT
            COALESCE(SUM(CASE WHEN status = 'generating' THEN 1 ELSE 0 END), 0) AS active
        FROM kometes
        WHERE dispatch_group = ${dispatchGroup}
    `;
    return { active: row.active };
}

function claimQueuedGenerationDispatch(jobId) {
    const row = getJobRow(jobId);
    if (!row?.request_spec || row.status !== 'queued') return undefined;
    const requestSpec = decodeGenerationRequest(row.request_spec);
    const now = Date.now();
    const result = sql.run`
        UPDATE kometes
        SET status = 'generating', request_spec = NULL,
            dispatched_at = ${now}, updated_at = ${now}
        WHERE komet_id = ${jobId} AND status = 'queued' AND request_spec IS NOT NULL
    `;
    if (result.changes !== 1) return undefined;
    updateGenerationJobWorkflowStep(jobId, 'waiting_job');
    return {
        job: rowToJob({
            ...row,
            status: 'generating',
            request_spec: null,
            dispatched_at: now,
        }, false),
        requestSpec,
    };
}

function setGenerationJobHeaders(jobId, status, headers) {
    sql.run`
        UPDATE kometes
        SET response_status = ${status}, response_headers = ${JSON.stringify(headers || {})}, updated_at = ${Date.now()}
        WHERE komet_id = ${jobId}
    `;
}

function finishGenerationJob(jobId, status, finishReason, error = null, rawBytes) {
    const now = Date.now();
    const job = getJobRow(jobId);
    const journalBytes = Number.isSafeInteger(rawBytes) && rawBytes >= 0
        ? rawBytes
        : generationJournalStore.size(job?.zodiac_id, jobId);
    const rebuildingProjection = status === 'generated'
        && finishReason === 'projection_rebuilt'
        && job?.status === 'failed'
        && job?.finish_reason === 'projection_error';
    if (!['queued', 'generating'].includes(job?.status) && !rebuildingProjection) {
        // Cancellation can win while the stream unwinds; keep it but still reconcile the journal length.
        if (job) setRawBytes(journalBytes, jobId);
        return false;
    }
    sql.run`
        UPDATE kometes
        SET status = ${status}, finish_reason = ${finishReason || null}, error = ${error || null},
            raw_bytes = ${journalBytes}, request_spec = NULL, completed_at = ${now}, updated_at = ${now}
        WHERE komet_id = ${jobId}
    `;
    updateGenerationJobWorkflowStep(
        jobId,
        status === 'generated' ? 'output_ready' : 'failed',
    );
    if (job?.zodiac_id && getGenerationWorkflow(job.zodiac_id, false)?.context?.kind === 'llm-request') {
        updateGenerationWorkflowStep(job.zodiac_id, 'request.llm', {
            status: status === 'generated' ? 'completed' : 'failed',
        });
        finishGenerationWorkflow(job.zodiac_id,
            status === 'generated' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'failed');
    }
    if (job?.komet_type === 'model' && job.zodiac_id && status !== 'generated') {
        updateGenerationWorkflowStep(job.zodiac_id, 'model.main', {
            status: 'failed',
            metadata: {
                schemaVersion: 1,
                error: String(error || finishReason || `Model generation ended as ${status}`),
            },
        });
        // The client may retry a job within the same step, so only an explicit cancellation is terminal here.
        if (status === 'cancelled') {
            cancelGenerationWorkflow(job.zodiac_id, 'cancelled');
        }
    }
    return true;
}

function readGenerationJobRaw(jobId) {
    const job = getJobRow(jobId);
    return generationJournalStore.readAll(job?.zodiac_id, jobId);
}

function readGenerationJobEvents(jobId) {
    const job = getJobRow(jobId);
    return generationJournalStore.readAll(job?.zodiac_id, jobId, 'events');
}

function replaceGenerationJobEvents(jobId, events) {
    const job = getJobRow(jobId);
    if (!job) return false;
    generationJournalStore.replace(job.zodiac_id, jobId, 'events', events);
    return true;
}

function setGenerationJobProjection(jobId, projection) {
    const now = Date.now();
    const json = JSON.stringify(projection);
    const result = sql.run`
        UPDATE kometes
        SET normalized_projection = ${json}, projection_error = NULL,
            projected_at = ${now}, updated_at = ${now}
        WHERE komet_id = ${jobId}
          AND json_extract(${json}, '$.source') = 'server'
          AND COALESCE(json_extract(normalized_projection, '$.source'), '') <> 'provider'
    `;
    return result.changes === 1;
}

function setGenerationJobProviderResult(jobId, projection) {
    const now = Date.now();
    const json = JSON.stringify(projection);
    const result = sql.run`
        UPDATE kometes
        SET normalized_projection = ${json}, projection_error = NULL,
            projected_at = ${now}, updated_at = ${now}
        WHERE komet_id = ${jobId}
          AND json_extract(normalized_projection, '$.source') = 'server'
          AND json_extract(normalized_projection, '$.awaitingProviderResult') = 1
          AND json_extract(${json}, '$.source') = 'provider'
          AND status = 'generated'
          AND materialized_at IS NULL
          AND COALESCE(json_extract(${json}, '$.awaitingProviderResult'), 0) <> 1
    `;
    return result.changes === 1;
}

function setGenerationJobProjectionError(jobId, error) {
    const result = sql.run`
        UPDATE kometes
        SET projection_error = ${String(error ?? '')}, updated_at = ${Date.now()}
        WHERE komet_id = ${jobId}
    `;
    return result.changes === 1;
}

function updateGenerationJobMetadata(jobId, generationInfo, promptInfo) {
    const result = sql.run`
        UPDATE kometes
        SET generation_info = ${jsonOrNull(generationInfo)}, prompt_info = ${jsonOrNull(promptInfo)},
            updated_at = ${Date.now()}
        WHERE komet_id = ${jobId}
    `;
    return result.changes === 1;
}

function listRecoverableGenerationJobs(limit = 50) {
    const normalized = Math.max(1, Math.min(200, Number(limit) || 50));
    return sql.all`
        SELECT * FROM phaesphoros
        ORDER BY updated_at DESC
        LIMIT ${normalized}
    `.map(row => rowToJob(row, false));
}

function getEarlierRecoverableGenerationWorkflowJob(characterId, roomId, createdAt) {
    return rowToJob(
        sql.get`
            SELECT * FROM phaesphoros
            WHERE zodiac_id IS NOT NULL
              AND character_id = ${characterId}
              AND room_id = ${roomId}
              AND created_at < ${createdAt}
            ORDER BY created_at ASC
            LIMIT 1
        `,
        false,
    );
}

function listRecoverableAuxiliaryJobs(limit = 200) {
    const normalized = Math.max(1, Math.min(500, Number(limit) || 200));
    return sql.all`
        SELECT *
        FROM kometes
        WHERE komet_type <> 'model'
          AND operation_context IS NOT NULL
          AND status IN ('queued', 'generating', 'generated', 'cancelled', 'interrupted', 'failed_partial', 'failed')
          AND materialized_at IS NULL
        ORDER BY created_at ASC
        LIMIT ${normalized}
    `.map(row => rowToJob(row, false));
}

function listGenerationJobsNeedingProjection(limit = 200, schemaVersion = 1) {
    const normalized = Math.max(1, Math.min(500, Number(limit) || 200));
    return sql.all`
        SELECT *
        FROM kometes
        WHERE raw_bytes > 0
          AND response_decoder IS NOT NULL
          AND response_status >= 200
          AND response_status < 300
          AND (
            normalized_projection IS NULL
            OR COALESCE(json_extract(normalized_projection, '$.schemaVersion'), 0) <> ${Number(schemaVersion) || 1}
            OR COALESCE(json_extract(normalized_projection, '$.source'), '') <> 'server'
          )
          AND COALESCE(json_extract(normalized_projection, '$.source'), '') <> 'provider'
          AND status IN ('generated', 'interrupted', 'cancelled', 'failed_partial', 'failed')
        ORDER BY updated_at ASC
        LIMIT ${normalized}
    `
        .map(row => rowToJob(row, false));
}

function markGenerationMaterialized(jobId) {
    return withTransaction(db, () => {
        const job = sql.get`
            UPDATE kometes
            SET materialized_at = ${Date.now()}, updated_at = ${Date.now()}
            WHERE komet_id = ${jobId}
            RETURNING komet_type, status, zodiac_id
        `;
        if (!job) return false;
        updateGenerationJobWorkflowStep(
            jobId,
            job.komet_type !== 'model' && job.status !== 'generated' ? 'failed' : 'completed',
        );
        if (job.komet_type !== 'model' || !job.zodiac_id) return true;
        if (getWorkflowRow(job.zodiac_id)?.status === 'cancelled') {
            releaseCancelledSnapshots(job.zodiac_id);
        } else {
            updateGenerationWorkflowStep(
                job.zodiac_id,
                'message.materialize',
                { status: 'completed' },
                { kind: 'message.materialize', recoveryPolicy: 'resume' },
            );
        }
        return true;
    });
}

function pruneRetainedGenerationJobs(retentionMs = GENERATION_RETENTION_MS) {
    const cutoff = Date.now() - Math.max(0, Number(retentionMs) || 0);
    const deletedJobs = [];
    withTransaction(db, () => {
        // Recoverable output is kept for one day, then terminal jobs and journals are purged.
        for (const row of sql.all`
            SELECT komet_id, zodiac_id
            FROM kometes
            WHERE status NOT IN ('queued', 'generating')
              AND completed_at IS NOT NULL
              AND completed_at < ${cutoff}
            ORDER BY completed_at ASC, created_at ASC
        `) {
            sql.run`DELETE FROM kometes WHERE komet_id = ${row.komet_id}`;
            deletedJobs.push({ jobId: row.komet_id, workflowId: row.zodiac_id });
        }
    });
    for (const job of deletedJobs) {
        generationJournalStore.remove(job.workflowId, job.jobId);
    }
    const validJournals = new Set(allJobIds().map(row =>
        generationJournalStore.journalKey(row.zodiac_id, row.komet_id)));
    const orphaned = generationJournalStore.removeOrphans(validJournals, cutoff);
    let workflowsDeleted = 0;
    withTransaction(db, () => {
        sql.run`
            DELETE FROM zodiac_executions
            WHERE status IN ('completed', 'failed') AND completed_at < ${cutoff}
        `;
        sql.run`
            DELETE FROM zodiac_step_executions
            WHERE zodiac_id IN (
                SELECT zodiac_id FROM zodiacs
                WHERE status <> 'active' AND completed_at < ${cutoff}
            )
        `;
        sql.run`
            DELETE FROM zodiac_steps
            WHERE zodiac_id IN (
                SELECT zodiac_id FROM zodiacs
                WHERE status <> 'active' AND completed_at < ${cutoff}
            )
        `;
        sql.run`
            DELETE FROM hesperides
            WHERE zodiac_id IN (
                SELECT zodiac_id FROM zodiacs
                WHERE status <> 'active' AND completed_at < ${cutoff}
            )
        `;
        workflowsDeleted = sql.run`
            DELETE FROM zodiacs
            WHERE status <> 'active' AND completed_at < ${cutoff}
        `.changes;
    });
    return {
        deleted: deletedJobs.length,
        orphaned,
        workflowsDeleted,
        bytes: Number(sql.get`
            SELECT COALESCE(SUM(
                raw_bytes + length(CAST(COALESCE(normalized_projection, '') AS BLOB))
                + length(CAST(COALESCE(projection_error, '') AS BLOB))
                + length(CAST(COALESCE(generation_info, '') AS BLOB))
                + length(CAST(COALESCE(prompt_info, '') AS BLOB))
                + length(CAST(COALESCE(reroll_snapshot, '') AS BLOB))
                + length(CAST(COALESCE(operation_context, '') AS BLOB))
                + length(CAST(COALESCE(response_headers, '') AS BLOB))
                + length(CAST(COALESCE(error, '') AS BLOB))
            ), 0) AS total
            FROM kometes
            WHERE materialized_at IS NOT NULL
        `?.total) || 0,
    };
}

export {
    createSingleGenerationJob,
    createGenerationWorkflow,
    getGenerationWorkflow,
    getGenerationWorkflowInputChat,
    getActiveGenerationWorkflow,
    listActiveGenerationWorkflows,
    listReadyChatWorkflowJobs,
    claimGenerationWorkflowStep,
    claimGenerationWorkflowClientAction,
    hasGenerationWorkflowClientActionClaim,
    resolveGenerationWorkflowClientAction,
    consumeGenerationWorkflowClientActionJobs,
    updateGenerationWorkflowStep,
    finishGenerationWorkflow,
    cancelGenerationWorkflow,
    putGenerationWorkflowExecution,
    getGenerationWorkflowExecution,
    listQueuedGenerationWorkflowExecutions,
    claimGenerationWorkflowExecution,
    finishGenerationWorkflowExecution,
    listGenerationWorkflowJobs,
    acknowledgeTerminalGenerationJobsForRoom,
    createGenerationJob,
    getGenerationJob,
    setGenerationJobGenerating,
    listQueuedGenerationDispatches,
    getGenerationDispatchState,
    claimQueuedGenerationDispatch,
    setGenerationJobHeaders,
    readGenerationJobRaw,
    readGenerationJobEvents,
    replaceGenerationJobEvents,
    setGenerationJobProjection,
    setGenerationJobProviderResult,
    setGenerationJobProjectionError,
    updateGenerationJobMetadata,
    finishGenerationJob,
    listRecoverableGenerationJobs,
    getEarlierRecoverableGenerationWorkflowJob,
    listRecoverableAuxiliaryJobs,
    listGenerationJobsNeedingProjection,
    markGenerationMaterialized,
    pruneRetainedGenerationJobs,
};
