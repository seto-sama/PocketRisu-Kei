// Must stay the first import: database modules below open the save directory as they load.
import './useWorkingSaveDir.js';
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import compression from 'compression';
import { tokenizerAssetMiddleware } from './tokenizerAssets.js';
import { migrateCertificates } from './migrations/migrateCertificates.js';
import { migrateInlayInfo } from './migrations/inlayInfo.js';
import { codes as API_ERROR_CODES, normalizeApiError } from './utils/apiErrors.js';
import { createInlayService } from './inlay.js';
import { createAssetStore } from './assetStore.js';
import { createAuthService } from './auth.js';
import { createSnapshotService } from './snapshots.js';
import { createBackupLocation } from './backupLocation.js';
import { createBackupSettings } from './backupSettings.js';
import { installBackupStateRoutes } from './routes/backupState.js';
import { createCanonicalStorage } from './canonicalStorage.js';
import { createSyncHub, getSyncClientIdFromRequest, requireSyncClientId } from './syncHub.js';
import { getMimeFromExt } from './utils/mime.js';
import { existsSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import nodeCrypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { kvGet, kvSet, kvSetChunked, kvDel, kvDelPrefix, kvPage, kvSize, kvList, kvListWithSizes, kvSearchJson, kvCount, kvBytes, snapshotSetUsage, checkpointWal, gcChunks, chunkStore, db as sqliteDb } from './db.js';
import { checkpointDatabases } from './sqlite.js';
import { createAppDataStore } from './appDataStore.js';
import { createConfiguredLocalUrlProvider } from './configuredNetworkTargets.js';
import { createBookmarkStore } from './bookmarkStore.js';
import { createClipboardStore } from './clipboardStore.js';
import { logger, installProcessHandlers, expressErrorMiddleware } from './logs/logs.js';
import { createTriggerCodeLogger } from './triggerCodeLog.js';
import { REVENANT_CAPACITY } from './revenant/capacity.js';
import { db as revenantDb } from './revenant/persistence/connection.js';
import { systemDb, requestDb } from './logs/logDatabases.js';
import { getSaveDir } from './saveDir.js';
import {
    generationDb,
    finishGenerationWorkflow,
    getGenerationWorkflow,
    cancelGenerationWorkflow,
    pruneRetainedGenerationJobs,
    installRevenantGenerationRoutes,
    installImageGenerationJobRoutes,
    createImageGenerationJobService,
    createGenerationWorkers,
    createRevenantMaterializer,
    createRevenantPostprocessWorker,
    createGenerationWorkflowService,
} from './revenant/index.js';
import {
    createProviderJobRunner,
    normalizeForwardHeaders,
    sanitizeGenerationTargetUrl,
} from './revenant/providerJobRunner.js';
import { createServerImageActions } from './revenant/serverImageAction.js';
import { createCanonicalChatService } from './chatStore.js';
import { createPrivacyGuard } from './privacyGuard.js';
import { createOutboundPolicy } from './outboundPolicy.js';
import { createServerProviderActionExecutor } from './revenant/providerActions.js';
import { createGenerationJobCancellationService } from './revenant/generationWorkflowService.js';
import { installAuthRoutes } from './routes/auth.js';
import { installAuthenticatedBodyParsing } from './requestBody.js';
import { installImageTagRoutes } from './routes/imageTags.js';
import { installWebRoutes } from './routes/web.js';
import { installProxyRoutes } from './routes/proxy.js';
import { installFileFormatRoutes } from './routes/fileFormats.js';
import { installAssetRoutes } from './routes/assets/index.js';
import { installPluginStorageRoutes } from './routes/pluginStorage.js';
import { installEntityRoutes } from './routes/entities.js';
import { installDatabaseSupportRoutes } from './routes/database.js';
import { installLogsRoutes } from './routes/logs.js';
import { installBackupRoutes } from './routes/backup.js';
import { installBookmarksRoutes } from './routes/bookmarks.js';
import { installClipboardRoutes } from './routes/clipboard.js';
import { installChatsRoutes } from './routes/chats.js';
import { installMaintenanceRoutes } from './routes/maintenance.js';
import { installSystemRoutes } from './routes/system.js';
import { installTunnelRoutes } from './routes/tunnel.js';
import { installDriveRoutes } from './routes/drive.js';

const app = express();
const isDevelopment = process.argv.includes('--dev');
let viteDevServer = null;

let _vipsPromise = null
// wasm-vips uses top-level await; a lazy import keeps the graph require()-able.
const getVips = () => {
    if (!_vipsPromise) {
        _vipsPromise = import('wasm-vips').then(({ default: Vips }) => Vips()).catch(err => {
            _vipsPromise = null
            throw err
        })
    }
    return _vipsPromise
}
const appDataStore = createAppDataStore(sqliteDb, { onTriggerCodeRemoved: createTriggerCodeLogger(logger) });
const outboundPolicy = createOutboundPolicy({
    getAllowedLocalUrls: createConfiguredLocalUrlProvider(appDataStore),
});

const bookmarkStore = createBookmarkStore(sqliteDb);
const clipboardStore = createClipboardStore(sqliteDb);

installProcessHandlers();

let driveRoutes;

const databaseFiles = [
    { db: sqliteDb, schema: 'main' },
    { db: revenantDb, schema: 'main' },
    { db: systemDb, schema: 'main' },
    { db: requestDb, schema: 'main' },
    { db: requestDb, schema: 'request_script' },
];

let storageOperationQueue = Promise.resolve();
function queueStorageOperation(operation) {
    const operationRun = storageOperationQueue.then(operation, operation);
    storageOperationQueue = operationRun.catch(() => {});
    return operationRun;
}

const backupLocation = createBackupLocation({ kvGet });
const { backupState, DEFAULT_BACKUPS_DIR, BACKUP_FILENAME_REGEX } = backupLocation;
const snapshots = createSnapshotService({
    sqliteDb, chunkStore, kvGet, kvSet, kvSetChunked, kvDel, kvSize, kvList, snapshotSetUsage,
    appDataStore, bookmarkStore, logger, backupLocation, queueStorageOperation,
    prepareDatabaseExport: () => canonicalStorage.prepareDatabaseExport(),
    normalizeLegacyDatabaseProjection: (...args) => canonicalStorage.normalizeLegacyDatabaseProjection(...args),
    syncTrashRetention: () => canonicalStorage.syncTrashRetention(),
});
const { scheduleBackupAndRotate } = snapshots;

const canonicalStorage = createCanonicalStorage({
    sqliteDb,
    kvGet,
    kvSetChunked,
    kvDel,
    kvDelPrefix,
    checkpointWal,
    appDataStore,
    bookmarkStore,
    snapshots,
    logger,
    scheduleBackupAndRotate,
    // Drive routes are installed later; trash cleanup re-arms once they exist.
    refreshTrashRetention: () => driveRoutes?.refreshTrashRetention?.(),
});
const {
    normalizeColdStorageStorageKey,
    normalizeColdStorageBackupBuffer,
    normalizeLegacyDatabaseProjection,
    readTrashRetentionDays,
    syncTrashRetention,
    ensureCanonicalStorage,
    prepareDatabaseExport,
    loadCanonicalChat,
    persistCanonicalChat,
} = canonicalStorage;

function shouldCompress(req, res) {
    const url = req.originalUrl || req.url;
    if (res.locals.skipCompression || url.startsWith('/api/backup/export')) {
        return false;
    }

    const contentType = String(res.getHeader('Content-Type') || '').toLowerCase();
    if (contentType.includes('text/event-stream')) {
        return false;
    }
    // gzip would buffer NDJSON keepalives until reverse proxies time out.
    if (contentType.includes('application/x-ndjson')) {
        return false;
    }
    if (contentType.startsWith('image/') || contentType.startsWith('video/') || contentType.startsWith('audio/')) {
        return false;
    }
    if (contentType.includes('application/octet-stream')) {
        return true;
    }
    return compression.filter(req, res);
}

app.use(compression({
    filter: shouldCompress,
}));
if (!isDevelopment) {
    app.use(tokenizerAssetMiddleware());
    app.use('/assets', express.static(path.join(process.cwd(), 'dist/assets'), {
        maxAge: '1y',
        immutable: true,
    }));
    app.use(express.static(path.join(process.cwd(), 'dist'), {index: false, maxAge: 0}));
}

const savePath = getSaveDir();
if(!existsSync(savePath)){
    mkdirSync(savePath)
}

const auth = createAuthService({ savePath });
const { checkAuth, checkDownloadAuth, sessionAuthMiddleware } = auth;
const privacyGuard = createPrivacyGuard({ savePath });
const isPrivacyGuardActive = () => privacyGuard.isEnabled();

const tunnelState = {
    tunnelProcess: null,
    tunnelUrl: null,
    tunnelStatus: 'off',
    tunnelError: null,
    tunnelStartTimeout: null,
    serverIsHttps: false,
};

function stopTunnel() {
    if (tunnelState.tunnelStartTimeout) { clearTimeout(tunnelState.tunnelStartTimeout); tunnelState.tunnelStartTimeout = null; }
    if (tunnelState.tunnelProcess) {
        try { tunnelState.tunnelProcess.kill('SIGTERM'); } catch {}
        tunnelState.tunnelProcess = null;
    }
    tunnelState.tunnelUrl = null;
    tunnelState.tunnelStatus = 'off';
    tunnelState.tunnelError = null;
}

const inlayService = createInlayService({
    inlayDir: path.join(savePath, 'inlays'),
    getVips,
    getMimeFromExt,
    onCompressionUpdate: status => syncHub.broadcastInlayCompressionUpdated(status),
});
migrateInlayInfo({ sqliteDb, kvList, kvGet, kvDel, inlayService });
const {
    inlayDir,
    isSafeInlayId,
    normalizeInlayExt,
    ensureInlayDir,
    getInlaySidecarPath,
    readInlayFile,
    listInlayFiles,
    writeInlayFile,
    sumInlayFsBytes,
} = inlayService;

const syncHub = createSyncHub({ getRevision: () => appDataStore.getState().revision });
const {
    isSyncClientConnected,
    broadcastDatabaseInvalidated,
    broadcastBookmarksInvalidated,
    broadcastClipboardInvalidated,
    broadcastPrivacyGuardChanged,
    publishChatCommitted,
    broadcastRevenantWorkflowUpdated,
} = syncHub;

const providerJobs = createProviderJobRunner({
    repository: generationDb,
    outboundPolicy,
    scheduleHypaWorkflowExecution: () => scheduleHypaWorkflowExecution(),
    scheduleRevenantPostprocess: () => scheduleRevenantPostprocess(),
});
const {
    generationRuntimeJobs,
    createGenerationRuntimeJob,
    markGenerationJobDone,
    runGenerationProviderJob,
} = providerJobs;
let imageGenerationJobService;

function countActiveProviderJobs() {
    return (imageGenerationJobService?.countActiveJobs() ?? 0) + providerJobs.countActiveJobs();
}

const generationWorkers = createGenerationWorkers({
    repository: generationDb,
    logger,
    generationRuntimeJobs,
    capacity: REVENANT_CAPACITY,
    countActiveProviderJobs,
    createGenerationRuntimeJob,
    runGenerationProviderJob,
    markGenerationJobDone,
    sanitizeGenerationTargetUrl,
    executeSummaryAction: input => executeServerProviderAction(input),
});
const {
    abortHypaWorkflowExecution,
    scheduleGenerationDispatch,
    scheduleHypaWorkflowExecution,
} = generationWorkers;

const canonicalChatService = createCanonicalChatService({
    queueStorageOperation,
    loadChat: loadCanonicalChat,
    getGenerationWorkflowInputChat: generationDb.getGenerationWorkflowInputChat,
    persistChat: persistCanonicalChat,
    publishChatCommitted,
});
imageGenerationJobService = createImageGenerationJobService({
    logger,
    capacity: REVENANT_CAPACITY,
    countActiveProviderJobs,
});

const {
    executeServerImageAction,
    scheduleImageGenerationWorkflow,
} = createServerImageActions({
    repository: generationDb,
    appDataStore,
    canonicalChatService,
    imageGenerationJobService,
    inlayService,
    getVips,
    kvGet,
    onWorkflowUpdated: broadcastRevenantWorkflowUpdated,
});
const revenantMaterializer = createRevenantMaterializer({
    repository: generationDb,
    canonicalChatService,
});
const generationWorkflowService = createGenerationWorkflowService({
    finishGenerationWorkflow,
    cancelGenerationWorkflow,
    generationRuntimeJobs,
    markGenerationJobDone,
    abortHypaWorkflowExecution,
    abortWorkflowWork: imageGenerationJobService.abortWorkflow,
    commitWorkflowInput: ({ characterId, roomId, input }) => canonicalChatService.commitDelta({
        characterId, chatId: roomId, changes: input.changes, expectedEtag: input.baseEtag, generationInput: true,
    }),
    updateGenerationWorkflowStep: generationDb.updateGenerationWorkflowStep,
    getGenerationWorkflow,
    materializeCancelledWorkflow: revenantMaterializer.materializeCancellation,
    publishCanonicalWorkflowChat: workflowId => {
        const workflow = getGenerationWorkflow(workflowId);
        if (!workflow) return false;
        return canonicalChatService.publishCurrent(
            workflow.characterId,
            workflow.roomId,
            'workflow-failed',
        );
    },
});
const executeServerProviderAction = createServerProviderActionExecutor({
    repository: generationDb,
    scheduleGenerationDispatch,
    sanitizeGenerationTargetUrl,
    getSettings: () => appDataStore.getEntity({ kind: 'settings' }),
    readInlay: async id => {
        const file = await readInlayFile(id);
        if (!file) return {};
        return {
            type: file.mime.split('/')[0],
            base64: `data:${file.mime};base64,${file.buffer.toString('base64')}`,
        };
    },
    writeMedia: async media => {
        const id = nodeCrypto.randomUUID();
        const ext = media.mime.split('/')[1]?.split(';')[0] || (media.kind === 'image' ? 'png' : 'mp3');
        await writeInlayFile(id, ext, Buffer.from(media.base64, 'base64'), {
            name: `generated-${media.kind}.${ext}`, type: media.kind, ext,
        });
        return `{{inlayeddata::${id}}}`;
    },
    cancelJob: createGenerationJobCancellationService({
            repository: generationDb,
            generationRuntimeJobs,
            isJobActive: status => ['queued', 'generating'].includes(status),
        }).cancel,
});
const revenantPostprocessWorker = createRevenantPostprocessWorker({
    repository: generationDb,
    logger,
    materializeGeneration: revenantMaterializer.materialize,
    onWorkflowUpdated: broadcastRevenantWorkflowUpdated,
    executeImageAction: executeServerImageAction,
    executeProviderAction: executeServerProviderAction,
});
const scheduleRevenantPostprocess = revenantPostprocessWorker.schedule;

function isAuthorizedUpgrade(req, reqUrl) {
    const header = Array.isArray(req.headers['risu-auth'])
        ? req.headers['risu-auth'][0]
        : req.headers['risu-auth'];
    const auth = reqUrl.searchParams.get('risu-auth') || (typeof header === 'string' ? header : '');
    req.headers['risu-auth'] = auth;
    return checkAuth(req, null, true);
}

function setupGenerationWebSocket(server) {
    const wsServer = new WebSocketServer({ noServer: true });
    const syncWsServer = new WebSocketServer({ noServer: true });
    server.on('upgrade', async (req, socket, head) => {
        try {
            if (viteDevServer && ['vite-hmr', 'vite-ping'].includes(req.headers['sec-websocket-protocol'])) return;
            const reqUrl = new URL(req.url, `http://${req.headers.host}`);
            if (reqUrl.pathname === '/sync') {
                const clientId = reqUrl.searchParams.get('client-id');
                if (!clientId || !await isAuthorizedUpgrade(req, reqUrl)) {
                    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
                    socket.destroy();
                    return;
                }
                syncWsServer.handleUpgrade(req, socket, head, (ws) => {
                    auth.trackSocket(ws, req.authSession);
                    syncWsServer.emit('connection', ws, req, clientId);
                });
                return;
            }
            const generationJournalMatch = reqUrl.pathname.match(
                /^\/api\/generation\/kometes\/([^/]+)\/journal\/ws$/,
            );
            if (!generationJournalMatch) {
                socket.destroy();
                return;
            }

            if (!await isAuthorizedUpgrade(req, reqUrl)) {
                socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
                socket.destroy();
                return;
            }

            const jobId = decodeURIComponent(generationJournalMatch[1]);
            if (!providerJobs.findJob(jobId)) {
                socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
                socket.destroy();
                return;
            }

            wsServer.handleUpgrade(req, socket, head, (ws) => {
                auth.trackSocket(ws, req.authSession);
                wsServer.emit('connection', ws, req, jobId);
            });
        } catch {
            socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
            socket.destroy();
        }
    });

    syncWsServer.on('connection', syncHub.handleSyncConnection);

    wsServer.on('connection', providerJobs.handleJournalConnection);
}

installAuthRoutes(app, {
    auth,
    privacyGuard,
    broadcastPrivacyGuardChanged,
});

installAuthenticatedBodyParsing(app, {
    checkAuth: checkDownloadAuth,
});

installImageGenerationJobRoutes(app, {
    checkProxyAuth: checkAuth, requireSyncClientId, service: imageGenerationJobService,
});

installImageTagRoutes(app, { checkAuth });

installRevenantGenerationRoutes(app, {
    checkProxyAuth: checkAuth,
    requireSyncClientId,
    isSyncClientConnected,
    sanitizeGenerationTargetUrl,
    normalizeForwardHeaders,
    createGenerationRuntimeJob,
    runGenerationProviderJob,
    scheduleGenerationDispatch,
    scheduleHypaWorkflowExecution,
    scheduleRevenantPostprocess,
    scheduleImageGenerationWorkflow,
    notifyRevenantWorkflowUpdated: broadcastRevenantWorkflowUpdated,
    terminateGenerationWorkflow: generationWorkflowService.terminateWorkflow,
    restoreGenerationInput: canonicalChatService.restoreGenerationInput,
    commitWorkflowInput: generationWorkflowService.commitInput,
    generationRuntimeJobs,
    countActiveProviderJobs,
    capacity: REVENANT_CAPACITY,
    randomUUID: () => nodeCrypto.randomUUID(),
});

installWebRoutes(app, {
    isPrivacyGuardActive,
    getDevServer: () => viteDevServer,
});

installProxyRoutes(app, {
    checkAuth,
    outboundPolicy,
});

installFileFormatRoutes(app, {
    checkAuth,
});

installAssetRoutes(app, {
    assetStore: createAssetStore({
        sqliteDb, kvGet, kvSet, kvDel, kvDelPrefix, kvPage, kvList, kvListWithSizes, kvSearchJson, kvCount, kvBytes,
        inlayService, queueStorageOperation, appDataStore, ensureCanonicalStorage, isPrivacyGuardActive,
    }),
    inlayService,
    sessionAuthMiddleware,
    checkAuth,
    requireSyncClientId,
});

installPluginStorageRoutes(app, {
    appDataStore, checkAuth, requireSyncClientId, queueStorageOperation, ensureCanonicalStorage,
});

installDatabaseSupportRoutes(app, {
    appDataStore,
    checkAuth,
    queueStorageOperation,
    ensureCanonicalStorage,
    requireSyncClientId,
    sessionAuthMiddleware,
});

installEntityRoutes(app, {
    appDataStore,
    checkAuth,
    queueStorageOperation,
    ensureCanonicalStorage,
    isPrivacyGuardActive,
    requireSyncClientId,
    syncTrashRetention,
    scheduleBackupAndRotate,
    broadcastDatabaseInvalidated,
    broadcastBookmarksInvalidated,
});

installLogsRoutes(app, {
    checkAuth,
    requireSyncClientId,
});

installBackupStateRoutes(app, {
    snapshots,
    backupSettings: createBackupSettings({ sqliteDb, kvGet, kvSet, snapshots, backupLocation, queueStorageOperation }),
    checkAuth, requireSyncClientId, broadcastDatabaseInvalidated, broadcastBookmarksInvalidated,
});

installBackupRoutes(app, {
    snapshots,
    backupLocation,
    checkDownloadAuth,
    normalizeLegacyDatabaseProjection,
    bookmarkStore,
    appDataStore,
    savePath,
    inlayDir,
    prepareDatabaseExport,
    normalizeInlayExt,
    isSafeInlayId,
    ensureInlayDir,
    normalizeColdStorageStorageKey,
    normalizeColdStorageBackupBuffer,
    checkAuth,
    listInlayFiles,
    getInlaySidecarPath,
    isInlayCompressionRunning: () => inlayService.getCompressionStatus().running,
    requireSyncClientId,
    queueStorageOperation,
    broadcastDatabaseInvalidated,
    broadcastBookmarksInvalidated,
    syncTrashRetention,
});

installBookmarksRoutes(app, {
    isPrivacyGuardActive,
    ensureCanonicalStorage,
    appDataStore,
    checkAuth,
    bookmarkStore,
    requireSyncClientId,
    loadCanonicalChat,
    broadcastBookmarksInvalidated,
});

installClipboardRoutes(app, {
    checkAuth,
    clipboardStore,
    isPrivacyGuardActive,
    requireSyncClientId,
    broadcastClipboardInvalidated,
});

installChatsRoutes(app, {
    checkAuth,
    ensureCanonicalStorage,
    isPrivacyGuardActive,
    appDataStore,
    requireSyncClientId,
    canonicalChatService,
    getSyncClientIdFromRequest,
});

installMaintenanceRoutes(app, {
    checkAuth,
    ensureCanonicalStorage,
    backupState,
    DEFAULT_BACKUPS_DIR,
    sumInlayFsBytes,
    appDataStore,
    BACKUP_FILENAME_REGEX,
    requireSyncClientId,
    queueStorageOperation,
    databaseFiles,
});

installSystemRoutes(app);

installTunnelRoutes(app, {
    checkAuth,
    tunnelState,
    stopTunnel,
});

driveRoutes = installDriveRoutes(app, {
    savePath,
    checkAuth,
    checkDownloadAuth,
    isPrivacyGuardActive,
    encodeThumbnail: inlayService.encodeThumbnail,
    getTrashRetentionDays: async () => {
        await ensureCanonicalStorage();
        return readTrashRetentionDays();
    },
});

if (isDevelopment) {
    app.use((req, res, next) => viteDevServer.middlewares(req, res, next));
}

app.use(expressErrorMiddleware);
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    err = normalizeApiError(err);
    const unsupportedRemote = err?.code === API_ERROR_CODES.UNSUPPORTED_REMOTE_SAVE;
    const requestedStatus = err?.statusCode ?? err?.httpStatus;
    const status = Number.isInteger(requestedStatus) && requestedStatus >= 400 && requestedStatus <= 599
        ? requestedStatus
        : unsupportedRemote ? 400 : 500;
    res.status(status).json({
        error: err?.message || 'internal server error',
        ...(err?.code ? { code: err.code } : {}),
        ...(err?.details ? { details: err.details } : {}),
    });
});

async function getHttpsOptions() {
    const sslPath = await migrateCertificates(process.cwd());
    const keyPath = path.join(sslPath, 'server.key');
    const certPath = path.join(sslPath, 'server.crt');

    try {
 
        await fs.access(keyPath);
        await fs.access(certPath);

        const [key, cert] = await Promise.all([
            fs.readFile(keyPath),
            fs.readFile(certPath)
        ]);
       
        return { key, cert };

    } catch (error) {
        if (error.code === 'ENOENT') {
            logger.info('[Server] No SSL certificate found, starting with HTTP');
        } else {
            logger.error('[Server] SSL setup errors:', error.message);
            console.log('[Server] Start the server with HTTP instead of HTTPS...');
        }
        return null;
    }
}

async function startServer() {
    try {
        const port = process.env.PORT || 6001;
        const httpsOptions = await getHttpsOptions();
        const protocol = httpsOptions ? 'https' : 'http';
        const server = httpsOptions ? https.createServer(httpsOptions, app) : http.createServer(app);
        tunnelState.serverIsHttps = Boolean(httpsOptions);
        if (isDevelopment) {
            const { createServer: createViteServer } = await import('vite');
            viteDevServer = await createViteServer({
                root: path.join(import.meta.dirname, '..'),
                appType: 'custom',
                server: { middlewareMode: true, ws: { server } },
            });
            console.log('[Server] Vite development mode enabled.');
        }
        setupGenerationWebSocket(server);
        server.listen(port, () => {
            console.log(`[Server] ${protocol.toUpperCase()} server is running.`);
            console.log(`[Server] ${protocol}://localhost:${port}/`);
            const setupPath = auth.setupLinkPath();
            if (setupPath) {
                console.log('[Server] No password is set. Open this one-time link to set it (replace localhost with the server address when connecting remotely):');
                console.log(`[Server] ${protocol}://localhost:${port}${setupPath}`);
            }
        });
    } catch (error) {
        logger.error('[Server] Failed to start server :', error);
        process.exit(1);
    }
}

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, async () => {
        console.log(`[Server] Received ${sig}, flushing pending data...`);
        await viteDevServer?.close();
        stopTunnel();
        await driveRoutes.stopTrashCleanup();
        const generationRuns = providerJobs.abortAll();
        imageGenerationJobService.abortAll();
        const imageGenerationRuns = [...imageGenerationJobService.jobs.values()]
            .map(job => job.runPromise)
            .filter(Boolean);
        if (generationRuns.length > 0) await Promise.allSettled(generationRuns);
        if (imageGenerationRuns.length > 0) await Promise.allSettled(imageGenerationRuns);
        checkpointDatabases(databaseFiles, 'TRUNCATE');
        process.exit(0);
    });
}

(async () => {
    const storageStartedAt = Date.now();
    console.log('[Startup] Checking storage migrations...');
    try {
        await ensureCanonicalStorage();
    } catch (error) {
        logger.error('[AppData] Failed to initialize canonical relational storage:', error);
        process.exitCode = 1;
        return;
    }
    console.log(`[Startup] Storage ready (${((Date.now() - storageStartedAt) / 1000).toFixed(1)}s).`);
    try { await providerJobs.rebuildMissingGenerationProjections(); }
    catch (error) { logger.error('[GenerationJob] Initial projection rebuild failed:', error); }
    try { pruneRetainedGenerationJobs(); }
    catch (error) { logger.error('[GenerationJob] Initial retention cleanup failed:', error); }
    scheduleGenerationDispatch();
    scheduleHypaWorkflowExecution();
    scheduleRevenantPostprocess();

    providerJobs.startGarbageCollection();

    await startServer();

    // TRUNCATE shrinks the -wal file so journal_size_limit takes effect.
    setInterval(() => checkpointDatabases(databaseFiles, 'TRUNCATE'), 5 * 60 * 1000);

    setInterval(() => {
        try { pruneRetainedGenerationJobs(); }
        catch (error) { logger.error('[GenerationJob] Retention cleanup failed:', error); }
        queueStorageOperation(() => gcChunks())
            .catch(error => logger.error('[Storage] Chunk garbage collection failed:', error));
    }, 60 * 60 * 1000);

})();
