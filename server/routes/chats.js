import { isChatHidden } from '../privacyGuardFilter.js';
import { encode } from 'msgpackr';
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
    bookmarkStore,
    broadcastBookmarksInvalidated,
}) {
    const sendChatNotFound = res => sendApiError(res, 404, codes.CHAT_NOT_FOUND);
    const isGuardedChat = (chaId, chatIndex, chatId) => isPrivacyGuardActive()
        && isChatHidden(appDataStore.exportFolderProjection(), chaId, chatIndex, chatId);

    app.get('/api/chat-content/:chaId/:chatIndex', async (req, res) => {
        if (!await checkAuth(req, res)) { return; }
        const chaId = req.params.chaId;
        const chatIndex = parseInt(req.params.chatIndex, 10);
        const expectedChatId = req.headers['x-chat-id'];

        await ensureCanonicalStorage();
        if (isGuardedChat(chaId, chatIndex, expectedChatId)) return sendChatNotFound(res);
        const resolvedChatId = expectedChatId || appDataStore.getChatStubAt(chaId, chatIndex)?.id;
        if (!resolvedChatId) return sendChatNotFound(res);
        const baseRevision = req.get('x-chat-base-revision');
        const baseEpoch = req.get('x-chat-base-epoch');
        const current = appDataStore.getChatRead(chaId, resolvedChatId,
            baseRevision !== undefined && baseEpoch ? { revision: Number(baseRevision), epoch: baseEpoch } : undefined);
        if (!current) return sendChatNotFound(res);
        const encoded = Buffer.from(encode(current.delta ? {
            chat: current.chat, messages: current.messages,
            ...(current.messageIds ? { messageIds: current.messageIds } : {}),
        } : current.chat));
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('x-chat-etag', current.etag);
        res.setHeader('x-chat-sync-revision', String(current.sync.revision));
        res.setHeader('x-chat-sync-epoch', current.sync.epoch);
        res.setHeader('Cache-Control', 'private, no-store');
        if (current.delta) res.setHeader('x-chat-delta', '1');
        res.send(encoded);
    });

    app.patch('/api/chat-content/:chaId/:chatIndex', async (req, res, next) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;
        try {
            const chaId = req.params.chaId;
            const chatIndex = parseInt(req.params.chatIndex, 10);
            const expectedChatId = req.headers['x-chat-id'];
            const changes = req.body?.changes;

            if (!Array.isArray(changes) || typeof expectedChatId !== 'string' || !expectedChatId) {
                return res.status(400).json({ error: 'Chat changes and x-chat-id required' });
            }

            if (isGuardedChat(chaId, chatIndex, expectedChatId)) return sendChatNotFound(res);

            const commit = await canonicalChatService.commitUserDelta({
                characterId: chaId,
                chatId: expectedChatId,
                changes,
                originClientId: getSyncClientIdFromRequest(req),
            });
            if (bookmarkStore.pruneChatMessages(chaId, expectedChatId,
                messageId => appDataStore.hasChatMessage(chaId, expectedChatId, messageId)) > 0) {
                broadcastBookmarksInvalidated(req);
            }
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
