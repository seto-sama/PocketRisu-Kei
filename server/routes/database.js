import { validateReferenceCandidates } from '../../shared/contentReferences.mjs';

function installDatabaseSupportRoutes(app, {
    appDataStore, checkAuth, queueStorageOperation, ensureCanonicalStorage,
    requireSyncClientId, sessionAuthMiddleware,
}) {
    app.post('/api/database/content-references', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        const { kind, candidates } = req.body ?? {};
        try { validateReferenceCandidates(kind, candidates); }
        catch (error) { return res.status(400).json({ error: error.message }); }
        const result = await queueStorageOperation(async () => {
            await ensureCanonicalStorage();
            return appDataStore.scanContentReferences(kind, candidates);
        });
        res.set('Cache-Control', 'no-store').json(result);
    });

    app.post('/api/database/flush', sessionAuthMiddleware, async (req, res) => {
        if (!requireSyncClientId(req, res)) return;
        await queueStorageOperation(async () => {
            res.send({ success: true, etag: appDataStore.getState().projectionEtag });
        });
    });
}

export { installDatabaseSupportRoutes };
