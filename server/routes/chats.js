import { isChatHidden } from '../privacyGuardFilter.js';
import { CanonicalChatCommitError } from '../chatStore.js';
import { codes, sendApiError } from '../utils/apiErrors.js';

function installChatsRoutes(app, {
    checkAuth,
    ensureCanonicalStorage,
    isPrivacyGuardActive,
    appDataStore,
    requireSyncClientId,
    canonicalChatService,
    getSyncClientIdFromRequest,
}) {
    const sendChatNotFound = res => sendApiError(res, 404, codes.CHAT_NOT_FOUND);
    const isGuardedChat = (chaId, chatId) => isPrivacyGuardActive()
        && isChatHidden(appDataStore.exportFolderProjection(), chaId, chatId);

    app.get('/api/chat-content/:chaId/:chatId', async (req, res) => {
        if (!await checkAuth(req, res)) { return; }
        const { chaId, chatId } = req.params;

        await ensureCanonicalStorage();
        if (isGuardedChat(chaId, chatId)) return sendChatNotFound(res);
        res.setHeader('Cache-Control', 'private, no-store');
        if (req.query.tail !== undefined) {
            const count = Number(req.query.tail);
            if (!Number.isSafeInteger(count) || count < 1) return res.status(400).json({ error: 'tail must be a positive integer' });
            const tail = appDataStore.getChatTailBody(chaId, chatId, count);
            if (!tail) return sendChatNotFound(res);
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('x-chat-message-offset', String(tail.offset));
            return res.send(tail.body);
        }
        const baseRevision = req.get('x-chat-base-revision');
        const baseEpoch = req.get('x-chat-base-epoch');
        const current = appDataStore.getChatReadBody(chaId, chatId,
            baseRevision !== undefined && baseEpoch ? { revision: Number(baseRevision), epoch: baseEpoch } : undefined);
        if (!current) return sendChatNotFound(res);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('x-chat-etag', current.etag);
        res.setHeader('x-chat-sync-revision', String(current.sync.revision));
        res.setHeader('x-chat-sync-epoch', current.sync.epoch);
        if (current.delta) res.setHeader('x-chat-delta', '1');
        res.send(current.body);
    });

    app.patch('/api/chat-content/:chaId/:chatId', async (req, res, next) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;
        try {
            const { chaId, chatId } = req.params;
            const changes = req.body?.changes;

            if (!Array.isArray(changes)) {
                return res.status(400).json({ error: 'Chat changes required' });
            }

            if (isGuardedChat(chaId, chatId)) return sendChatNotFound(res);

            const commit = await canonicalChatService.commitUserDelta({
                characterId: chaId,
                chatId,
                changes,
                originClientId: getSyncClientIdFromRequest(req),
            });
            res.json({ success: true, etag: commit.etag });
        } catch (error) {
            if (error instanceof CanonicalChatCommitError) {
                return res.status(error.httpStatus).json({
                    error: error.message,
                    ...(error.currentEtag ? { currentEtag: error.currentEtag } : {}),
                    ...(error.conflicts ? { conflicts: error.conflicts } : {}),
                    ...(error.code ? { code: error.code } : {}),
                });
            }
            next(error);
        }
    });
}

export { installChatsRoutes };
