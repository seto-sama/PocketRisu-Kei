import { encode, decode } from '../utils/messagePack.js';
import { createEntityService, EntityServiceError } from '../entityService.js';
import { binaryBodyParser } from '../utils/binaryHttp.js';
import { BINARY_MESSAGE_CONTENT_TYPE } from '../../src/ts/network/binaryMessage.ts';
import { PLUGIN_STORAGE_EXCLUSION_HEADER } from '../../shared/pluginStorageExclusion.mjs';

function installEntityRoutes(app, {
    appDataStore, checkAuth, queueStorageOperation, ensureCanonicalStorage,
    isPrivacyGuardActive, requireSyncClientId, syncTrashRetention,
    scheduleBackupAndRotate, broadcastDatabaseInvalidated,
    broadcastBookmarksInvalidated,
}) {
    const service = createEntityService({ appDataStore });
    const authenticated = async (req, res, next) => { if (await checkAuth(req, res)) next(); };
    const body = [binaryBodyParser('100mb'), (req, res, next) => {
        if (req.is(BINARY_MESSAGE_CONTENT_TYPE)) {
            try { req.body = decode(req.body); }
            catch (error) { return res.status(400).json({ error: error.message }); }
        }
        next();
    }];
    function options(req) {
        const raw = req.get(PLUGIN_STORAGE_EXCLUSION_HEADER);
        const result = { hideFolders: isPrivacyGuardActive() };
        if (!raw) return result;
        if (raw === 'all') return { ...result, excludeAllPluginStorage: true };
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
            return { ...result,
                excludedPluginNames: Array.isArray(parsed.plugins) ? parsed.plugins.filter(name => typeof name === 'string') : [],
                excludeUnclassifiedPluginStorage: parsed.unclassified === true,
            };
        } catch { throw new EntityServiceError('Invalid plugin storage exclusion header'); }
    }
    const handler = (operation, write = false) => async (req, res, next) => {
        if (write && !requireSyncClientId(req, res)) return;
        try {
            const result = await queueStorageOperation(async () => {
                await ensureCanonicalStorage();
                const result = operation(req);
                if (write) {
                    syncTrashRetention();
                    if (result.changed) {
                        scheduleBackupAndRotate();
                        broadcastDatabaseInvalidated(req, { entities: result.entities });
                        if (result.bookmarksChanged) broadcastBookmarksInvalidated(req);
                    }
                }
                return result;
            });
            if (!write) res.vary('Accept');
            if (!write && req.accepts(['application/json', BINARY_MESSAGE_CONTENT_TYPE]) === BINARY_MESSAGE_CONTENT_TYPE) {
                res.type(BINARY_MESSAGE_CONTENT_TYPE).send(encode(result));
            } else res.json(result);
        } catch (error) {
            if (!(error instanceof EntityServiceError) && !(error instanceof TypeError)) return next(error);
            res.status(error.status ?? 400).json({
                error: error.message, code: error.code ?? 'INVALID_ENTITY_REQUEST',
                ...(error.currentEtag ? { currentEtag: error.currentEtag } : {}),
                ...(Number.isSafeInteger(error.currentRevision) ? { currentRevision: error.currentRevision } : {}),
                ...(error.conflicts ? { conflicts: error.conflicts } : {}),
            });
        }
    };
    app.get('/api/cosmos/bootstrap', authenticated, handler(req => service.read(undefined, options(req))));
    app.post('/api/cosmos/read', authenticated, ...body, handler(req => {
        if (!Array.isArray(req.body?.targets)) throw new EntityServiceError('targets must be an array');
        return service.read(req.body.targets, options(req));
    }));
    app.patch('/api/cosmos/batch', authenticated, ...body, handler(req => service.apply(req.body, options(req)), true));
    app.post('/api/cosmos/initialize', authenticated, ...body, handler(req => service.initialize(req.body?.entries, req.body?.expectedRevision, req.body?.chats), true));
}

export { installEntityRoutes };
