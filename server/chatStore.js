import crypto from 'node:crypto';
import API_ERROR_CODES from '../shared/apiErrorCodes.json' with { type: 'json' };
import { normalizeJSON } from '../src/ts/storage/normalizeJSON.ts';
import { assertChatIdentity, optionalChatMetadataFields, runtimeOnlyChatFields } from '../shared/chatShape.mjs';
import { EntityIdValidationError } from '../shared/entityIds.mjs';
import { readChatCompatibility, stripChatCompatibility } from './bookmarkStore.js';
import {
    ChatResultMergeConflict,
    mergeGenerationChatResult,
} from './revenant/chatResultMerge.js';
import { resolveRevenantPostprocessRecipe } from './revenant/generation.js';
import { applyDelta, DeltaConflictError, DeltaValidationError } from '../shared/guardedDelta.mjs';

const MISSING_CHAT_ETAG = 'missing';

function computeChatEtag(chat) {
    if (!chat) return MISSING_CHAT_ETAG;
    const encoded = JSON.stringify(normalizeJSON(chat));
    return crypto.createHash('sha256').update(encoded).digest('hex');
}

// Metadata omission is authoritative; retaining body values would resurrect deleted fields.
function mergeChatMetadata(metadata, content) {
    const merged = { ...content, id: metadata.id || content.id || '', name: metadata.name };
    for (const field of optionalChatMetadataFields) {
        if (field in metadata) merged[field] = metadata[field];
        else delete merged[field];
    }
    return merged;
}

function prepareChatCommit(chat, chatId, options) {
    assertChatIdentity(chat, chatId);
    for (const field of runtimeOnlyChatFields) delete chat[field];
    const bookmarks = readChatCompatibility(chat, options);
    stripChatCompatibility(chat);
    return bookmarks;
}

function applyChatChanges(chat, changes, etag) {
    try { return applyDelta(chat, changes); }
    catch (error) {
        if (error instanceof DeltaConflictError) error.currentEtag = etag;
        throw error;
    }
}

class CanonicalChatCommitError extends Error {
    constructor(status, message, options = {}) {
        super(message);
        this.name = 'CanonicalChatCommitError';
        this.httpStatus = status;
        this.currentEtag = options.currentEtag;
        this.conflicts = options.conflicts;
        this.action = options.action;
        this.cancelled = options.cancelled;
        this.code = options.code;
    }
}

function createCanonicalChatService(options) {
    const {
        queueStorageOperation,
        loadChat,
        getGenerationWorkflowInputChat,
        persistChat,
        publishChatCommitted,
    } = options;

    function conflict(message, currentEtag, options = {}) {
        return new CanonicalChatCommitError(409, message, {
            currentEtag,
            code: API_ERROR_CODES.CHAT_CONTENT_CHANGED,
            ...options,
        });
    }

    function throwCommitError(error) {
        if (error instanceof DeltaConflictError || error?.name === 'AppDataConflictError') {
            throw conflict('Chat content changed on another client', error.currentEtag, {
                ...(error.conflicts ? { conflicts: error.conflicts.map(item => item.change.path) } : {}),
            });
        }
        if (error instanceof DeltaValidationError || error instanceof EntityIdValidationError) {
            throw new CanonicalChatCommitError(400, error.message);
        }
        throw error;
    }

    async function loadExistingChat(characterId, chatId) {
        const current = await loadChat(characterId, chatId);
        if (!current || !Array.isArray(current.chat?.message)) {
            throw new CanonicalChatCommitError(404, 'Target chat not found');
        }
        return current;
    }

    async function commit({ characterId, chatId, persist, reason, originClientId, finalize }) {
        let persisted;
        try { persisted = await persist(); }
        catch (error) { throwCommitError(error); }
        const result = { ...persisted, success: true };
        // Journal failures are retryable; don't roll back the canonical chat.
        await finalize?.(result);
        publishChatCommitted({
            characterId,
            chatId,
            etag: result.etag,
            reason,
            ...(result.bookmarksChanged ? { bookmarksChanged: true } : {}),
            ...(result.entities ? { entities: result.entities } : {}),
        }, originClientId);
        return result;
    }

    function commitDelta({ characterId, chatId, changes, originClientId, expectedEtag, generationInput = false }) {
        return queueStorageOperation(() => commit({
            characterId, chatId, originClientId,
            reason: generationInput ? 'generation-input' : 'user-edit',
            persist: () => persistChat({ characterId, chatId, changes, expectedEtag, generationInput }),
        }));
    }

    async function commitGenerationResult({
        job,
        workflow,
        chat,
        mutationPatch,
        isAlreadyCommitted,
        finalize,
    }) {
        return queueStorageOperation(async () => {
            if (isAlreadyCommitted?.()) {
                return { success: true, alreadyCommitted: true };
            }
            const current = await loadExistingChat(job.characterId, job.roomId);
            const baseChat = workflow
                ? getGenerationWorkflowInputChat(workflow.workflowId)
                : undefined;
            if (!baseChat?.id || !Array.isArray(baseChat.message)) {
                throw new CanonicalChatCommitError(409, 'Workflow has no durable chat merge base');
            }
            let candidate;
            try {
                candidate = mergeGenerationChatResult(
                    baseChat,
                    chat,
                    current.chat,
                    resolveRevenantPostprocessRecipe(workflow.context, baseChat),
                    workflow.steps?.find(step => step.key === 'message.materialize')?.metadata?.responses,
                );
            } catch (error) {
                throw new CanonicalChatCommitError(
                    409,
                    error instanceof Error ? error.message : String(error),
                    error instanceof ChatResultMergeConflict
                        ? { conflicts: error.paths, action: error.action, cancelled: error.cancelled }
                        : undefined,
                );
            }
            return commit({
                characterId: job.characterId,
                chatId: job.roomId,
                reason: 'generation-result',
                persist: () => persistChat({
                    characterId: job.characterId,
                    chatId: job.roomId,
                    chat: candidate,
                    expectedEtag: current.etag,
                    mutationPatch,
                }),
                finalize,
            });
        });
    }

    // Positional postprocess patches must use the submitting page's message order.
    async function restoreGenerationInput(characterId, chatId, { changes, baseEtag, metadata }) {
        const current = await loadExistingChat(characterId, chatId);
        if (current.etag !== baseEtag) {
            throw conflict('Chat content changed on another client', current.etag);
        }
        try {
            const candidate = applyChatChanges(current.chat, changes, current.etag);
            assertChatIdentity(candidate, chatId);
            return mergeChatMetadata(metadata, candidate);
        } catch (error) {
            throwCommitError(error);
        }
    }

    async function commitServerMutation({
        characterId,
        chatId,
        mutate,
        reason = 'server-mutation',
    }) {
        return queueStorageOperation(async () => {
            const current = await loadExistingChat(characterId, chatId);
            const candidate = current.chat;
            const mutated = await mutate(candidate);
            return commit({
                characterId,
                chatId,
                reason,
                persist: () => persistChat({
                    characterId,
                    chatId,
                    chat: mutated || candidate,
                    expectedEtag: current.etag,
                }),
            });
        });
    }

    async function publishCurrent(characterId, chatId, reason = 'canonical-handoff') {
        return queueStorageOperation(async () => {
            const current = await loadChat(characterId, chatId);
            if (!current) return false;
            publishChatCommitted({
                characterId,
                chatId,
                etag: current.etag,
                reason,
            });
            return true;
        });
    }

    return {
        restoreGenerationInput,
        commitDelta,
        commitGenerationResult,
        commitServerMutation,
        publishCurrent,
    };
}

export {
    MISSING_CHAT_ETAG,
    computeChatEtag,
    mergeChatMetadata,
    prepareChatCommit,
    applyChatChanges,
    CanonicalChatCommitError,
    createCanonicalChatService,
};
