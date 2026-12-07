export { globalFetch } from './network/globalFetch';
import { clearUndoHistory } from './undo'
import { getChatPage, setChatPage } from './storage/chatSelection.svelte'
import { sleep } from "./util"
import { createEntityId } from 'src/ts/id';
import { tick } from "svelte";
import { get } from "svelte/store";
import streamSaver from 'streamsaver';
import { setDatabase, type Chat, type Database, type Message, type character, getDatabase, pocketKeiVer, getCurrentCharacter, loadTogglesFromChat, normalizeChat } from "./storage/database.svelte";
import { DBState, selIdState, invalidateChatRoom, claimLoadingOverlay, dismissClaimedLoadingOverlay, uiState, selectCharacter } from "./stores.svelte";
import { alertError, notifyError } from "./alert.svelte";
import { sha256Hex } from "src/ts/hash";
import { EntityBaseline, type SaveChanges } from "./storage/entityBaseline";
import { databaseToEntities, diffEntities, entitiesToDatabase, mergeEntityEntries } from '../../shared/entities.mjs';
import type { EntityPatch } from './storage/nodeStorage';
import { discardPendingChatSaves, fetchChatFromServer, getChatServerEtag, isHydrating, saveChatToServer, ensureChatHydrated, convertStubsToPlaceholders, setChatServerEtag, mergeHydratedChatWithMetadata } from "./storage/chatStorage";
import {
    acknowledgeProjectionOnlyChatConflict,
    cloneChatValue,
    discardAllChatWorkingCopies,
    discardAllChatGenerationProjections,
    consumeChatSyncApplied,
    listDirtyChatWorkingCopies,
    markChatWorkingCopyDirty,
    markChatSyncApplied,
    observeChatGenerationProjection,
    rebaseChatWorkingCopy,
    pruneChatServerStates,
} from './storage/chatWorkingCopy';
import { reissueChatIds } from './chatClone';
import { reconcilePendingChanges } from "./storage/patchRebase";
import { chooseEntitySaveConflict } from './storage/saveConflict';
import { DeltaSave } from './storage/deltaSave';
import type { PatchItemResult } from './storage/nodeStorage';
import {
    isClientWritableCharacterField,
    visitClientWritableRootValues,
} from './storage/persistenceShape';
import { forageStorage } from "./storage/autoStorage";
import { getAssetUrl } from './storage/assetTransport';
import {
    registerSyncedDatabaseHandler,
    reconcileHydratedChats,
    type SyncedDatabaseOptions,
} from './sync/databaseSync';
import { ConflictError, getSyncClientId } from "./storage/nodeStorage";
import { ChatSaveError, SaveConflictError, SaveRetryPolicy, isCancelledSaveConflict, type SaveAttemptResult } from './storage/storageRequest';
import { updateAnimationDurationMultiplier } from "./gui/animation";
import { updateColorScheme, updateTextThemeAndCSS } from "./gui/colorscheme";
import { language } from "src/lang";
import { updateGuisize } from "./gui/guisize";
import { deepTouch } from "./gui/deepTouch.svelte";
import {
    createFetchLogEntry,
    clearServerFetchLogs as clearServerFetchLogsRequest,
    setServerFetchLogLimit as setServerFetchLogLimitRequest,
    deleteServerFetchLog as deleteServerFetchLogRequest,
    formatFetchLogValue,
    getServerFetchLogByChatId as getServerFetchLogByChatIdRequest,
    getServerFetchLogById as getServerFetchLogByIdRequest,
    getServerFetchLogs as getServerFetchLogsRequest,
    type FetchLog,
    type FetchLogPage,
    type FetchLogPageOptions,
    type FetchLogSummary,
    type RequestLogClearScope,
} from "./requestLogStore";
import {
    configureRevenantGenerationClient,
} from "./process/revenant/transport";
import {
    configureNativeFetchLogging,
    fetchNative,
    type FetchNativeArgs,
} from './network/nativeFetch';

export { fetchNative, type FetchNativeArgs }

export { forageStorage }
configureRevenantGenerationClient({
    createAuth: () => forageStorage.createAuth(),
    getSyncClientId,
})

export type { FetchLog, FetchLogPage, FetchLogSummary, RequestLogStorage } from "./requestLogStore";

let fetchLog: FetchLog[] = $state([])

function pushFetchLog(log: Omit<FetchLog, 'id' | 'timestamp' | 'clientId' | 'platform'> & { id?: string, timestamp?: number, clientId?: string, platform?: string }) {
    const entry = createFetchLogEntry(log)
    fetchLog.unshift(entry)
    return entry
}

configureNativeFetchLogging({
    create: entry => pushFetchLog(entry as Parameters<typeof pushFetchLog>[0]).id,
    update: (id, response, status, success) => {
        const entry = fetchLog.find(log => log.id === id)
        if (!entry) return
        entry.response = formatFetchLogValue(response)
        entry.responseType = 'stream'
        if (status !== undefined) entry.status = status
        if (success !== undefined) entry.success = success
    },
})

export { downloadFile } from './download'

// The server serves assets directly, so the browser caches them through HTTP headers.
export async function getFileSrc(loc: string) {
    return getAssetUrl(loc)
}

export async function readImage(data: string) {
    return await forageStorage.getItem(data)
}

export async function saveAsset(data: Uint8Array, customId: string = '', fileName: string = '') {
    let id = ''
    if (customId !== '') {
        id = customId
    }
    else {
        try {
            id = await sha256Hex(data)
        } catch (error) {
            id = createEntityId()
        }
    }
    let fileExtension: string = 'png'
    if (fileName) {
        fileExtension = fileName.split('.').pop()
    }
    let form = `assets/${id}.${fileExtension}`
    const replacer = await forageStorage.setItem(form, data)
    if (replacer) {
        return replacer
    }
    return form
}

export let saving = $state({
    state: false
})

interface ImmediateSaveOptions {
    forceFullWrite?: boolean
    requireSuccess?: boolean
    characterIds?: string[]
    chatTargets?: { characterId: string, chatId: string }[]
}

let requestImmediateSaveImpl: ((options?: ImmediateSaveOptions) => Promise<void> | void) = () => {}
let entitySyncBaseline: Database | null = null

// Repeated server rejections should not flood the notification tray.
const CHAT_GUARD_TOAST_INTERVAL_MS = 5 * 60 * 1000
let lastChatGuardToastTs = 0

function showChatGuardToastThrottled() {
    const now = Date.now()
    if (now - lastChatGuardToastTs < CHAT_GUARD_TOAST_INTERVAL_MS) return
    lastChatGuardToastTs = now
    notifyError(language.errors.chatGuardTitle, {
        description: `${language.errors.chatGuardDesc}`,
        source: 'chat-guard',
    })
}

export function requestImmediateSave(options?: ImmediateSaveOptions) {
    return requestImmediateSaveImpl(options)
}

export function setEntitySyncBaseline(data: Database | null) {
    entitySyncBaseline = data ? structuredClone(data) as Database : null
}

export async function saveDb(onReady?: () => Promise<void>) {
    let changed = false
    let syncApplying = false
    let saveInFlight: Promise<void> | null = null
    let cancelPendingSave = () => {}
    const knownChatIdsByCharacter = new Map<string, Set<string>>(
        (getDatabase()?.characters ?? [])
            .filter(character => character?.chaId)
            .map(character => [
                character.chaId,
                new Set((character.chats ?? []).map(chat => chat?.id).filter(Boolean)),
            ])
    )
    const changeTracker: SaveChanges = {
        character: [],
        chat: [],
        root: false,
        botPreset: false,
        modules: false,
        plugins: false,
        pluginCustomStorage: false
    }

    let patcher = new EntityBaseline()
    let acceptedEntityBaseline: Database | null = null
    function acceptPatcherBaseline() {
        acceptedEntityBaseline = patcher.getBaselineSnapshot()
    }
    let acceptedEntityRevision = forageStorage.getDbRevision()
    type EntitySaveSnapshot = { base: Database, local: Database, tracked: SaveChanges }
    async function readProjectionWorkingCopy(snapshot: EntitySaveSnapshot) {
        const currentPatcher = new EntityBaseline()
        await currentPatcher.init(snapshot.base)
        mergeTrackedChanges(snapshot.tracked, changeTracker)
        await currentPatcher.set(getDatabase(), snapshot.tracked)
        return currentPatcher.getBaselineSnapshot()
    }
    const entityDeltaSave = new DeltaSave<EntitySaveSnapshot, PatchItemResult, EntityPatch>(
        async (request, snapshot) => {
            while (true) {
                const result = await forageStorage.patchEntities(request)
                if (result.success) return result
                const error = new ConflictError('Database fields changed concurrently', result.etag ?? '', result.conflictCode)
                if (result.chatGuardRejected) {
                    console.error('[Save] Server rejected patch — chat-internal field ops detected server-side')
                    showChatGuardToastThrottled()
                }
                if (!result.conflict) throw error
                const projection = await forageStorage.getBootstrapDatabase<Database>()
                if (!projection.database) throw error
                snapshot.local = await readProjectionWorkingCopy(snapshot)
                const resolved = await chooseEntitySaveConflict(snapshot.base, snapshot.local, projection.database)
                const pendingChanges = structuredClone(changeTracker)
                const runtime = reconcilePendingChanges(
                    snapshot.local, JSON.parse(JSON.stringify(getDatabase())), resolved,
                ).mergedValue
                syncApplying = true
                try { await replaceRuntimeDatabase(runtime) }
                finally { syncApplying = false }
                requeueTrackedChanges(pendingChanges)
                snapshot.base = projection.database
                snapshot.local = resolved
                request.operations = diffEntities(databaseToEntities(snapshot.base), databaseToEntities(resolved))
                if (request.operations.length === 0) return { success: true, etag: projection.etag, revision: projection.revision }
            }
        },
        async (snapshot, result) => {
            await patcher.init(snapshot.local)
            acceptPatcherBaseline()
            if (result.revision !== undefined) acceptedEntityRevision = result.revision
        },
    )
    await patcher.init(entitySyncBaseline ?? getDatabase())
    acceptPatcherBaseline()
    entitySyncBaseline = null

    async function resetPatcherToAcceptedBaseline() {
        patcher = new EntityBaseline()
        await patcher.init(acceptedEntityBaseline)
    }

    function hasTrackedChanges(toSave: SaveChanges) {
        return !!(
            toSave.botPreset ||
            toSave.modules ||
            toSave.plugins ||
            toSave.pluginCustomStorage ||
            toSave.root ||
            toSave.character.length > 0 ||
            toSave.chat.length > 0
        )
    }

    function takeTrackedChanges() {
        const toSave = structuredClone(changeTracker)
        clearTrackedChanges()
        return toSave
    }

    function clearTrackedChanges() {
        changeTracker.character = []
        changeTracker.chat = []
        changeTracker.root = false
        changeTracker.botPreset = false
        changeTracker.modules = false
        changeTracker.plugins = false
        changeTracker.pluginCustomStorage = false
    }

    // Install fetched/rebased state without its reactive effects counting as local save intent.
    async function replaceRuntimeDatabase(
        data: Database,
        serverAppliedTargets: SyncedDatabaseOptions['serverAppliedChats'] = [],
    ) {
        changed = false
        cancelPendingSave()
        clearTrackedChanges()
        const previousIndex = selIdState.selId
        const previousCharacterId = getDatabase()?.characters?.[previousIndex]?.chaId
        setDatabase(data)
        if (previousCharacterId) {
            const nextIndex = data.characters.findIndex(character =>
                character?.chaId === previousCharacterId)
            selectCharacter(nextIndex)
        }
        for (const target of serverAppliedTargets ?? []) {
            const character = DBState.db.characters?.find(item =>
                item?.chaId === target.characterId)
            const chat = character?.chats?.find(item => item?.id === target.chatId)
            if (chat && !chat._placeholder) {
                markChatSyncApplied(chat)
            }
        }
        pruneChatServerStates(DBState.db.characters.flatMap(character =>
            character.chats.filter(chat => chat?.id && !chat._placeholder)
                .map(chat => ({ characterId: character.chaId, chatId: chat.id }))))
        await tick()
        clearTrackedChanges()
        cancelPendingSave()
    }

    async function flushServerDbKeepalive() {
        try {
            fetch('/api/db/flush', {
                method: 'POST',
                keepalive: true,
                credentials: 'same-origin',
                headers: {
                    'x-sync-client-id': getSyncClientId(),
                },
            }).catch(() => {})
        } catch {
        }
    }

    $effect.root(() => {

        let knownCharacterIds = new Set<string>((getDatabase()?.characters ?? []).map((character) => character?.chaId).filter(Boolean))
        let didInitRootEffect = false
        let didInitBotPresetEffect = false
        let didInitModulesEffect = false
        let didInitPluginsEffect = false
        let didInitPluginStorageEffect = false
        let didInitGeneralEffect = false
        let trackedActiveChatKey = ''

        const debounceTime = 500;
        let saveTimeout: ReturnType<typeof setTimeout> | null = null;

        function saveTimeoutExecute() {
            if (syncApplying) return
            if (saveTimeout) {
                clearTimeout(saveTimeout);
            }
            saveTimeout = setTimeout(() => {
                changed = true;
            }, debounceTime);
        }
        cancelPendingSave = () => {
            if (saveTimeout) {
                clearTimeout(saveTimeout)
                saveTimeout = null
            }
        }

        function flushImmediate() {
            if (syncApplying) return
            if (saveTimeout) {
                clearTimeout(saveTimeout);
                saveTimeout = null;
            }
            changed = true;
            void triggerSave()
            void flushServerDbKeepalive()
        }
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flushImmediate();
        });
        window.addEventListener('pagehide', flushImmediate);

        $effect(() => {
            for (const key in DBState.db) {
                if (
                    key !== 'characters' && key !== 'botPresets' && key !== 'modules' &&
                    key !== 'plugins' && key !== 'pluginCustomStorage'
                ) {
                    visitClientWritableRootValues(key, DBState.db[key], deepTouch)
                }
            }
            if (!didInitRootEffect) {
                didInitRootEffect = true
                return
            }
            changeTracker.root = true
            saveTimeoutExecute()
        })
        $effect(() => {
            DBState.db.activePromptPresetId
            try { deepTouch(DBState.db.botPresets) } catch (e) {
                console.warn('[Save] deepTouch(botPresets) failed:', e)
                return
            }
            if (!didInitBotPresetEffect) {
                didInitBotPresetEffect = true
                return
            }
            changeTracker.botPreset = true
            saveTimeoutExecute()
        })
        $effect(() => {
            try { deepTouch(DBState.db.modules) } catch (e) {
                console.warn('[Save] deepTouch(modules) failed:', e)
                return
            }
            if (!didInitModulesEffect) {
                didInitModulesEffect = true
                return
            }
            changeTracker.modules = true
            saveTimeoutExecute()
        })
        $effect(() => {
            deepTouch(DBState.db.plugins)
            if (!didInitPluginsEffect) {
                didInitPluginsEffect = true
                return
            }
            changeTracker.plugins = true
            saveTimeoutExecute()
        })
        $effect(() => {
            deepTouch(DBState.db.pluginCustomStorage)
            if (!didInitPluginStorageEffect) {
                didInitPluginStorageEffect = true
                return
            }
            changeTracker.pluginCustomStorage = true
            saveTimeoutExecute()
        })
        $effect(() => {
            const currentCharacterIds = (DBState?.db?.characters ?? []).map((character) => character?.chaId).filter(Boolean)
            deepTouch(currentCharacterIds)

            const currentCharacterIdSet = new Set<string>(currentCharacterIds)
            for (const previousCharacterId of knownCharacterIds) {
                if (!currentCharacterIdSet.has(previousCharacterId)) {
                    changeTracker.character = [previousCharacterId, ...changeTracker.character.filter((v) => v !== previousCharacterId)]
                }
            }
            knownCharacterIds = currentCharacterIdSet

            if (DBState?.db?.characters?.[selIdState.selId]) {
                const activeCharacter = DBState.db.characters[selIdState.selId]
                for (const key in DBState.db.characters[selIdState.selId]) {
                    // Chat bodies use their own save queue.
                    if (key !== 'chats' && isClientWritableCharacterField(key)) {
                        deepTouch(DBState.db.characters[selIdState.selId][key])
                    }
                }
                deepTouch(DBState.db.characters[selIdState.selId].chats.map(c => ({
                    id: c.id,
                    name: c.name,
                    lastDate: c.lastDate,
                    folderId: c.folderId,
                })))
                if (changeTracker.character[0] !== DBState.db.characters[selIdState.selId]?.chaId) {
                    changeTracker.character.unshift(DBState.db.characters[selIdState.selId]?.chaId)
                }
                if (!syncApplying) {
                    const knownChatIds = knownChatIdsByCharacter.get(activeCharacter.chaId) ?? new Set<string>()
                    for (const chat of activeCharacter.chats ?? []) {
                        if (chat?.id && !chat._placeholder && !knownChatIds.has(chat.id)) {
                            markChatWorkingCopyDirty(
                                activeCharacter.chaId,
                                chat.id,
                                getChatServerEtag(activeCharacter.chaId, chat.id),
                            )
                        }
                    }
                }
            }
            if (!didInitGeneralEffect) {
                didInitGeneralEffect = true
                changeTracker.character = []
                changeTracker.chat = []
                return
            }
            saveTimeoutExecute()
        })
        $effect(() => {
            const activeChar = DBState?.db?.characters?.[selIdState.selId]
            const activeChat = activeChar?.chats?.[getChatPage(activeChar)]
            if (activeChat) {
                deepTouch(activeChat)
            }

            const activeChaId = activeChar?.chaId ?? ''
            const activeChatId = activeChat?.id ?? ''
            const activeKey = activeChaId && activeChatId ? `${activeChaId}|${activeChatId}` : ''

            if (!activeKey) {
                trackedActiveChatKey = ''
                return
            }

            if (syncApplying) return

            // Selecting a different chat establishes a new baseline; only later edits are dirty.
            if (trackedActiveChatKey !== activeKey) {
                trackedActiveChatKey = activeKey
                return
            }

            if (isHydrating(activeChaId, activeChatId)) {
                return
            }

            if (consumeChatSyncApplied(activeChat)) return

            const projectionChange = observeChatGenerationProjection(activeChaId, activeChat)
            if (projectionChange === 'projection') return
            // Legacy streams lack target ownership metadata, so keep the former protection.
            if (projectionChange === 'inactive' && activeChat.isStreaming) return

            markChatWorkingCopyDirty(
                activeChaId,
                activeChatId,
                getChatServerEtag(activeChaId, activeChatId),
            )

            if (
                changeTracker.chat[0]?.[0] !== activeChaId ||
                changeTracker.chat[0]?.[1] !== activeChatId
            ) {
                changeTracker.chat.unshift([activeChaId, activeChatId])
            }
            saveTimeoutExecute()
        })
    })

    registerSyncedDatabaseHandler(async (data, etag, options) => {
        if (saveInFlight) await saveInFlight
        if (options?.revision !== undefined
            && acceptedEntityRevision !== null && options.revision < acceptedEntityRevision) {
            window.dispatchEvent(new CustomEvent('risu-sync-refresh-requested', { detail: { allChats: options.authoritativeChatReset } }))
            return
        }
        const pendingChanges = structuredClone(changeTracker)
        if (options?.entityEntries && acceptedEntityBaseline) {
            const fetched = new Map(data.characters.map(character => [character.chaId, character]))
            const canonical = entitiesToDatabase(structuredClone(mergeEntityEntries(databaseToEntities(acceptedEntityBaseline), options.entityEntries))) as Database
            for (const character of canonical.characters) {
                const bodies = new Map((fetched.get(character.chaId)?.chats ?? []).map(chat => [chat.id, chat]))
                character.chats = convertStubsToPlaceholders(character.chats).map(stub => {
                    const body = bodies.get(stub.id)
                    return body && !body._placeholder ? mergeHydratedChatWithMetadata(body, stub) : stub
                })
            }
            data = canonical
        }
        let nextBaseline = data
        if (acceptedEntityBaseline && !options?.authoritativeChatReset) {
            const localPatcher = new EntityBaseline()
            await localPatcher.init(acceptedEntityBaseline)
            await localPatcher.set(getDatabase(), pendingChanges)
            const reconciled = reconcilePendingChanges(acceptedEntityBaseline, localPatcher.getBaselineSnapshot(), data)
            data = reconciled.mergedValue
            nextBaseline = reconciled.baseline
        }
        if (!options?.authoritativeChatReset) reconcileHydratedChats(data, options?.serverAppliedChats ?? [])
        syncApplying = true
        try {
            if (options?.authoritativeChatReset) {
                clearUndoHistory()
                discardAllChatWorkingCopies()
                discardAllChatGenerationProjections()
                discardPendingChatSaves()
                entityDeltaSave.clear()
            }
            await replaceRuntimeDatabase(data, options?.serverAppliedChats)
            updateColorScheme()
            updateTextThemeAndCSS()
            updateAnimationDurationMultiplier()
            updateGuisize()
            patcher = new EntityBaseline()
            await patcher.init(nextBaseline)
            acceptPatcherBaseline()
            if (options?.revision !== undefined) acceptedEntityRevision = options.revision
            forageStorage.setDbEtag(etag)
            updateKnownChatsAfterSuccessfulSave()
            if (!options?.authoritativeChatReset) {
                requeueTrackedChanges(pendingChanges)
                changeTracker.chat = listDirtyChatWorkingCopies().map(chat => [
                    chat.characterId,
                    chat.chatId,
                ])
            }
            changed = hasTrackedChanges(changeTracker)
        } finally {
            syncApplying = false
        }
    })

    function mergeTrackedChanges(target: SaveChanges, toSave: SaveChanges) {
        target.character = [...new Set([...toSave.character, ...target.character])]
        const chatSeen = new Set<string>()
        target.chat = [...toSave.chat, ...target.chat].filter((chatPair) => {
            const key = `${chatPair?.[0] ?? ''}|${chatPair?.[1] ?? ''}`
            if (chatSeen.has(key)) {
                return false
            }
            chatSeen.add(key)
            return true
        })
        target.botPreset = target.botPreset || toSave.botPreset
        target.modules = target.modules || toSave.modules
        target.plugins = target.plugins || toSave.plugins
        target.pluginCustomStorage = target.pluginCustomStorage || toSave.pluginCustomStorage
        target.root = target.root || toSave.root
    }

    function requeueTrackedChanges(toSave: SaveChanges) {
        mergeTrackedChanges(changeTracker, toSave)
    }

    function collectChatsToPersist(db: Database, toSave: SaveChanges): [string, string][] {
        const chatsToPersist: [string, string][] = []
        const seen = new Set<string>()
        const pushChat = (chaId: string, chatId: string) => {
            if (!chaId || !chatId) return
            const key = `${chaId}|${chatId}`
            if (seen.has(key)) return
            seen.add(key)
            chatsToPersist.push([chaId, chatId])
        }

        for (const [chaId, chatId] of toSave.chat) pushChat(chaId, chatId)
        for (const target of listDirtyChatWorkingCopies()) pushChat(target.characterId, target.chatId)
        for (const character of db.characters) {
            if (knownChatIdsByCharacter.has(character.chaId)) continue
            for (const chat of character.chats ?? []) {
                if (chat?.id && !chat._placeholder) pushChat(character.chaId, chat.id)
            }
        }

        for (const chaId of toSave.character) {
            const char = db.characters.find(c => c?.chaId === chaId)
            if (!char) continue
            const knownChatIds = knownChatIdsByCharacter.get(chaId) ?? new Set<string>()
            for (const chat of char.chats ?? []) {
                if (!chat?.id || chat._placeholder) continue
                if (!knownChatIds.has(chat.id)) {
                    pushChat(chaId, chat.id)
                }
            }
        }

        return chatsToPersist
    }

    function updateKnownChatsAfterSuccessfulSave() {
        knownChatIdsByCharacter.clear()
        for (const character of acceptedEntityBaseline?.characters ?? []) {
            knownChatIdsByCharacter.set(character.chaId, new Set((character.chats ?? []).map(chat => chat.id)))
        }
    }

    async function persistTrackedChanges(
        toSave: SaveChanges,
        options?: {
            forceFullWrite?: boolean
        }
    ): Promise<SaveAttemptResult> {
        const db = getDatabase()
        if (!db.characters) {
            await sleep(1000)
            return 'noop'
        }

        // A new relational character has no chat rows until its projection is accepted,
        // so its chat bodies wait until after the metadata phase.
        const newCharacterIds = new Set(
            db.characters.filter(character => !knownChatIdsByCharacter.has(character.chaId)).map(character => character.chaId)
        )
        const trackedChats = collectChatsToPersist(db, toSave)
        const deferredNewCharacterChats = trackedChats.filter(([chaId]) => newCharacterIds.has(chaId))
        const chatsBeforeProjection = deferredNewCharacterChats.length > 0
            ? trackedChats.filter(([chaId]) => !newCharacterIds.has(chaId))
            : trackedChats

        const failedChats: [string, string][] = []
        const chatErrors: unknown[] = []
        const persistChat = async (
            chaId: string,
            chatId: string,
            options?: { establishServerBaseline?: boolean },
        ) => {
            const char = db.characters.find(c => c.chaId === chaId)
            if (!char) return
            const chatIndex = char.chats.findIndex(c => c.id === chatId)
            if (chatIndex === -1) return
            const chat = char.chats[chatIndex]
            if (chat._placeholder) return
            try {
                if (options?.establishServerBaseline) {
                    const serverChat = await fetchChatFromServer(chaId, chatIndex, chatId)
                    if (!serverChat) {
                        throw new Error(`New chat metadata was not created for ${chaId}/${chatId}`)
                    }
                    rebaseChatWorkingCopy(
                        chaId,
                        chatId,
                        getChatServerEtag(chaId, chatId),
                    )
                }
                await saveChatToServer(chaId, chatIndex, chatId, chat, {
                    tracked: true,
                    getChat: () => getDatabase().characters
                        .find(character => character.chaId === chaId)?.chats
                        .find(current => current.id === chatId),
                })
            } catch (e) {
                if (
                    e instanceof ConflictError
                    && acknowledgeProjectionOnlyChatConflict(chaId, chat)
                ) {
                    if (e.currentEtag) setChatServerEtag(chaId, chatId, e.currentEtag)
                    window.dispatchEvent(new Event('risu-sync-refresh-requested'))
                    return
                }
                console.error(`[Save] Failed to save chat ${chaId}/${chatId}:`, e)
                failedChats.push([chaId, chatId])
                chatErrors.push(e)
            }
        }

        for (const [chaId, chatId] of chatsBeforeProjection) {
            await persistChat(chaId, chatId)
        }
        const hasIndependentProjectionChanges = !!(
            toSave.root ||
            toSave.botPreset ||
            toSave.modules ||
            toSave.plugins ||
            toSave.pluginCustomStorage ||
            toSave.character.length > 0
        )
        if (failedChats.length > 0 && !hasIndependentProjectionChanges) {
            throw new ChatSaveError(failedChats, false, chatErrors)
        }

        let saved = false
        let projectionUnchanged = false
        let newEtag: string | undefined

        await entityDeltaSave.flush()
        const patchData = await patcher.set(db, structuredClone(toSave))
        if (patchData.operations.length === 0) {
            // Hydration and selection alone do not create entity edits.
            saved = true
            projectionUnchanged = true
        } else {
            let patchResult
            try {
                const baseline = patcher.getBaselineSnapshot()
                patchResult = await entityDeltaSave.save({ operations: patchData.operations }, {
                    base: acceptedEntityBaseline,
                    local: baseline,
                    tracked: structuredClone(toSave),
                })
            } catch (error) {
                // The patcher advances its baseline while building a patch; keep the last accepted one until acked,
                // since DeltaSave replays an uncertain request first.
                await resetPatcherToAcceptedBaseline()
                throw error
            }
            saved = true
            if (patchResult.etag) {
                newEtag = patchResult.etag
                forageStorage.setDbEtag(patchResult.etag)
            }
        }
        if (!saved) {
            await resetPatcherToAcceptedBaseline()
            throw new Error('Entity batch save failed')
        }

        // Acknowledged even if a deferred chat body fails later; imported chats already have stable ids.
        if (!projectionUnchanged) acceptPatcherBaseline()

        for (const [chaId, chatId] of deferredNewCharacterChats) {
            await persistChat(chaId, chatId, { establishServerBaseline: true })
        }

        updateKnownChatsAfterSuccessfulSave()

        if (newEtag) {
            forageStorage.setDbEtag(newEtag)
        }

        // A stale or conflicting chat body must not roll back an unrelated
        // settings/module projection that the server already accepted.
        if (failedChats.length > 0) {
            throw new ChatSaveError(failedChats, true, chatErrors)
        }

        return 'saved'
    }

    const saveRetry = new SaveRetryPolicy()

    async function triggerSave(options?: {
        forceFullWrite?: boolean
        requireSuccess?: boolean
    }): Promise<void> {
        if (syncApplying) {
            if (options?.requireSuccess) throw new SaveConflictError()
            return
        }
        if (saveInFlight) {
            await saveInFlight
            // Shared autosave promises absorb errors; exports must verify a successful attempt.
            if (options?.requireSuccess) return triggerSave(options)
            return
        }

        const toSave = takeTrackedChanges()
        if (!hasTrackedChanges(toSave) && !options?.forceFullWrite) {
            return
        }

        let failure: { error: unknown } | undefined
        saveInFlight = (async () => {
            saving.state = true
            try {
                const result = await saveRetry.runAttempt(() => persistTrackedChanges(toSave, options))
                if (result === 'noop' && hasTrackedChanges(toSave)) {
                    if (options?.requireSuccess) throw new SaveConflictError()
                    requeueTrackedChanges(toSave)
                    changed = true
                }
            } catch (error) {
                if (error instanceof ChatSaveError && error.projectionSaved) {
                    const failedKeys = new Set(error.failedChats.map(([characterId, chatId]) => `${characterId}|${chatId}`))
                    changeTracker.chat = [
                        ...error.failedChats,
                        ...changeTracker.chat.filter(([characterId, chatId]) => !failedKeys.has(`${characterId}|${chatId}`)),
                    ]
                } else {
                    requeueTrackedChanges(toSave)
                }
                if (options?.requireSuccess) {
                    saveRetry.reset()
                    changed = true
                    failure = { error }
                    return
                }
                const decision = saveRetry.recordFailure(error)
                if (!decision.retry) {
                    // Keep dirty targets but stop the retry loop and any earlier debounce; a later edit retries with a fresh budget.
                    cancelPendingSave()
                    changed = false
                    saveRetry.reset()
                    if (!isCancelledSaveConflict(error)) alertError(error)
                }
                else {
                    if (!(error instanceof SaveConflictError)) console.error(error)
                    await sleep(decision.delayMs)
                    changed = true
                }
            } finally {
                saving.state = false
                saveInFlight = null
            }
        })()

        await saveInFlight
        if (failure) throw failure.error
        // A strict caller must also persist edits made during this attempt before exporting.
        if (options?.requireSuccess && hasTrackedChanges(changeTracker)) {
            return triggerSave(options)
        }
    }

    requestImmediateSaveImpl = async (options) => {
        // Include this call's changes even if an earlier save is still finishing.
        if (saveInFlight) await saveInFlight
        for (const characterId of options?.characterIds ?? []) {
            if (characterId) {
                changeTracker.character = [
                    characterId,
                    ...changeTracker.character.filter((trackedId) => trackedId !== characterId),
                ]
            }
        }
        for (const target of options?.chatTargets ?? []) {
            if (!target.characterId || !target.chatId) continue
            changeTracker.chat = [
                [target.characterId, target.chatId],
                ...changeTracker.chat.filter(([characterId, chatId]) =>
                    characterId !== target.characterId || chatId !== target.chatId),
            ]
        }
        changed = true
        await tick()
        await triggerSave({
            forceFullWrite: options?.forceFullWrite,
            requireSuccess: options?.requireSuccess,
        })
    }

    if (onReady) {
        // Initialize reactive dirty tracking before startup migrations edit the database.
        await tick()
        await onReady()
    }

    while (true) {
        if (!changed) {
            await sleep(200)
            continue
        }
        changed = false
        await triggerSave()
        await sleep(100)
    }
}

export async function getFetchData(id: string): Promise<FetchLog | null> {
    for (const log of fetchLog) {
        if (log.chatId === id) {
            return log;
        }
    }
    try {
        return await getServerFetchLogByChatIdRequest(
            id,
            () => forageStorage.createAuth(),
        );
    } catch {
        return null;
    }
}

export function checkCharOrder() {
    const db = getDatabase()
    db.characterOrder = db.characterOrder ?? []
    if (db.hiddenCharacterIds?.length) {
        const knownIds = new Set(db.characters.map(character => character.chaId))
        const hiddenIds = [...new Set(db.hiddenCharacterIds)].filter(id => knownIds.has(id))
        if (hiddenIds.length !== db.hiddenCharacterIds.length) db.hiddenCharacterIds = hiddenIds
    }
    const orderedIds = new Set<string>()
    for (let i = 0; i < db.characterOrder.length; i++) {
        const folder = db.characterOrder[i]
        if (typeof (folder) !== 'string' && folder) {
            for (const f of folder.data) {
                orderedIds.add(f)
            }
        }
        if (typeof (folder) === 'string') {
            orderedIds.add(folder)
        }
    }

    const charIds = new Set<string>()

    for (let i = 0; i < db.characters.length; i++) {
        const char = db.characters[i]
        const charId = char.chaId
        if (!char.trashTime) {
            charIds.add(charId)
        }
        if (!orderedIds.has(charId)) {
            if (charId !== '§temp' && !char.trashTime) {
                db.characterOrder.push(charId)
            }
        }
    }


    for (let i = 0; i < db.characterOrder.length; i++) {
        const data = db.characterOrder[i]
        if (typeof (data) !== 'string') {
            if (!data) {
                db.characterOrder.splice(i, 1)
                i--;
                continue
            }
            for (let i2 = 0; i2 < data.data.length; i2++) {
                const data2 = data.data[i2]
                if (!charIds.has(data2)) {
                    data.data.splice(i2, 1)
                    i2--;
                }
            }
            if (data.data.length === 0) {
                db.characterOrder.splice(i, 1)
                i--;
                continue
            }
            db.characterOrder[i] = data
        }
        else {
            if (!charIds.has(data)) {
                db.characterOrder.splice(i, 1)
                i--;
            }
        }
    }


}

export function getFetchLogs() {
    return fetchLog
}

export function clearFetchLogs(scope: RequestLogClearScope) {
    if (scope === 'all') {
        fetchLog = []
        return
    }
    fetchLog = fetchLog.map(log => ({
        ...log,
        body: '',
        header: '',
        response: '',
        payloadAvailable: false,
    }))
}

export function deleteFetchLog(id: string) {
    fetchLog = fetchLog.filter(log => log.id !== id)
}

export async function getServerFetchLogs(options: FetchLogPageOptions = {}): Promise<FetchLogPage> {
    return getServerFetchLogsRequest(() => forageStorage.createAuth(), options)
}

export async function getServerFetchLogById(id: string): Promise<FetchLog> {
    return getServerFetchLogByIdRequest(id, () => forageStorage.createAuth())
}

export async function clearServerFetchLogs(scope: RequestLogClearScope) {
    return clearServerFetchLogsRequest(() => forageStorage.createAuth(), scope)
}

export async function setServerFetchLogLimit(maxBytes: number) {
    return setServerFetchLogLimitRequest(() => forageStorage.createAuth(), maxBytes)
}

export async function deleteServerFetchLog(id: string) {
    return deleteServerFetchLogRequest(id, () => forageStorage.createAuth())
}

export function openURL(url: string) {
    window.open(url, "_blank")
}

export class LocalWriter {
    writer: WritableStreamDefaultWriter

    async init(name = 'Binary', ext = ['bin']): Promise<boolean> {
        const writableStream = streamSaver.createWriteStream(name + '.' + ext[0])
        this.writer = writableStream.getWriter()
        return true
    }

    async write(data: Uint8Array): Promise<void> {
        await this.writer.write(data)
    }

    async close(): Promise<void> {
        await this.writer.close()
    }
}

export class VirtualWriter {
    buf = new AppendableBuffer()

    write(data: Uint8Array): void {
        this.buf.append(data)
    }

    /** Closing is a no-op so this matches the writer interface. */
    close(): void {
    }
}

export class AppendableBuffer {
    deapended: number = 0
    #buffer: Uint8Array
    #byteLength: number = 0

    constructor() {
        this.#buffer = new Uint8Array(128)
    }

    get buffer(): Uint8Array {
        return this.#buffer.slice(0, this.#byteLength)
    }

    append(data: Uint8Array) {
        const requiredLength = this.#byteLength + data.length
        if (this.#buffer.byteLength < requiredLength) {
            let newLength = this.#buffer.byteLength * 2
            while (newLength < requiredLength) {
                newLength *= 2
            }
            const newBuffer = new Uint8Array(newLength)
            newBuffer.set(this.#buffer)
            this.#buffer = newBuffer
        }
        this.#buffer.set(data, this.#byteLength)
        this.#byteLength += data.length
    }

    deappend(length: number) {
        this.#buffer = this.#buffer.slice(length)
        this.deapended += length
        this.#byteLength -= length
    }

    slice(start: number, end: number) {
        return this.#buffer.subarray(0, this.#byteLength).slice(start - this.deapended, end - this.deapended)
    }

    length() {
        return this.#byteLength + this.deapended
    }

    clear() {
        this.#buffer = new Uint8Array(128)
        this.#byteLength = 0
        this.deapended = 0
    }
}

export class BlankWriter {
    constructor() {
    }

    async init() {
    }

    async write(key: string, data: Uint8Array | string) {
    }

    async end() {
    }
}

export function getVersionString(): string {
    return pocketKeiVer
}

export function aiLawApplies(): boolean {
    // No jurisdiction check: assuming it applies avoids legal exposure.
    return true
}

export function aiWatermarkingLawApplies(): boolean {
    // No jurisdiction check: very few countries require watermarking.
    return false
}

export const chatFoldedState = $state<{
    data: null| {
        targetCharacterId: string,
        targetChatId: string,
        targetMessageId: string,
    }
}>({
    data: null
})

// Exported, so $derived can't be used here.
export let chatFoldedStateMessageIndex = $state({
    index: -1
})

$effect.root(() => {
    $effect(() => {
        const target = chatFoldedState.data
        if(!target){
            chatFoldedStateMessageIndex.index = -1
            return
        }
        const char = DBState.db.characters[selIdState.selId]
        const chat = char?.chats?.[getChatPage(char)]
        if(!chat || target.targetCharacterId !== char.chaId || target.targetChatId !== chat.id){
            chatFoldedState.data = null
            return
        }
        const messageIndex = chat.message.findIndex((v) => v.chatId === target.targetMessageId)
        if(messageIndex === -1){
            console.warn('Target message for folding id' + target.targetMessageId + ' not found')
        }
        chatFoldedStateMessageIndex.index = messageIndex
    })
})

export function foldChatToMessage(targetMessageIdOrIndex: string | number) {
    let targetMessageId = ''
    if (typeof targetMessageIdOrIndex === 'number') {
        const char = getCurrentCharacter()
        const chat = char.chats[getChatPage(char)]
        const message = chat.message[targetMessageIdOrIndex]
        targetMessageId = message.chatId
    }
    else{
        targetMessageId = targetMessageIdOrIndex
    }
    const char = getCurrentCharacter()
    const chat = char.chats[getChatPage(char)]
    chatFoldedState.data = {
        targetCharacterId: char.chaId,
        targetChatId: chat.id,
        targetMessageId: targetMessageId,
    }
}

export function hydrateSelectedChat(char: character, index: number, source: string) {
    const capturedCharacterId = char.chaId
    const capturedChatId = char.chats[index].id
    let cancelled = false
    const releaseOverlay = claimLoadingOverlay(language.loading ?? '', () => {
        cancelled = true
        uiState.chatDeselected = true
        releaseOverlay()
    })
    void ensureChatHydrated(char, index).then((hydrated) => {
        if(cancelled) return
        const activeCharacter = DBState.db.characters[selIdState.selId]
        const activeChat = activeCharacter?.chats[getChatPage(activeCharacter)]
        if (
            hydrated
            && activeCharacter?.chaId === capturedCharacterId
            && activeChat?.id === capturedChatId
            && !activeChat._placeholder
        ) {
            loadTogglesFromChat(activeChat)
        }
    }).catch((e) => {
        console.error(`[${source}] hydration failed:`, e)
    }).finally(() => {
        if(!cancelled) releaseOverlay()
    })
}

export function changeChatTo(IdOrIndex: string | number) {
    let index = -1
    if (typeof IdOrIndex === 'number') {
        index = IdOrIndex
    }

    if (typeof IdOrIndex === 'string') {
        const currentCharacter = getCurrentCharacter()
        index = currentCharacter.chats.findIndex((v) => {
            return v.id === IdOrIndex
        })
    }

    if(index === -1){
        return
    }

    uiState.chatDeselected = false
    const char = DBState.db.characters[selIdState.selId]
    const newChat = char.chats[index]
    setChatPage(char, index)
    if(newChat){
        dismissClaimedLoadingOverlay()
        if(newChat._placeholder){
            hydrateSelectedChat(char, index, 'changeChatTo')
        } else {
            loadTogglesFromChat(newChat)
        }
    }
    invalidateChatRoom()
}

export function createChatCopyName(
    originalName: string,
    type: 'Copy'|'Branch',
    chats = getCurrentCharacter().chats,
): string {
    let name = originalName.replaceAll(/\(((Copy|Branch)( \d+)?)\)$/g, '').trim()
    let copyIndex = 1
    let newName = `${name} (${type})`
    while (chats.find((v) => v.name === newName)) {
        copyIndex++
        newName = `${name} (${type} ${copyIndex})`
    }
    return newName
}

export async function createPersistedChatCopy(
    character: character,
    source: Chat,
    type: 'Copy' | 'Branch',
    prepare?: (copy: Chat) => void,
): Promise<Chat> {
    const sourceMessageIds = source.message.map(message => message.chatId)
    const copy = normalizeChat(cloneChatValue(source))
    copy.name = createChatCopyName(copy.name, type, character.chats)
    prepare?.(copy)
    reissueChatIds(copy, sourceMessageIds)

    return createPersistedChat(character, copy)
}

export async function createPersistedChat(
    character: character,
    chat: Chat,
    index = 0,
): Promise<Chat> {
    character.chats.splice(index, 0, chat)
    // The per-chat save queue snapshots later edits only after this creation commit's ETag is acked.
    changeChatTo(chat.id)

    markChatWorkingCopyDirty(character.chaId, chat.id)
    await saveChatToServer(character.chaId, index, chat.id, chat)
    await requestImmediateSave({ characterIds: [character.chaId] })
    return chat
}
