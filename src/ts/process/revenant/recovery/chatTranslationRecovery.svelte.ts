import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { createSubscriber } from 'svelte/reactivity'
import { DBState, selIdState } from '../../../stores.svelte'
import {
    acknowledgeRecoverableTranslation,
    getRecoverableTranslationCacheKeyForTarget,
    isRecoverableTranslationSnapshotLoaded,
    subscribeRecoverableTranslations,
} from '../auxiliary'
import type { RevenantChatMessageTranslationTarget } from '../types'
import { getTranslationSourceKey } from '../../../translator/translationMask'
import type { MarkdownRenderMode } from '../../../parser/types'
import {
    recoverRevenantTranslationJobs,
    type RevenantTranslationCache,
} from './translationRecovery'

type ParseMessageMarkdown = (data: string, mode: MarkdownRenderMode) => Promise<string>

export interface RevenantChatTranslationRecoveryScope {
    characterId: string
    roomId: string
}

export interface RevenantChatTranslationRecoverySnapshot {
    pending: boolean
    cacheKey: string | null
    scope: RevenantChatTranslationRecoveryScope | null
    target: RevenantChatMessageTranslationTarget | null
}

export interface RevenantChatTranslationRecovery {
    readonly pending: boolean
    readonly inspectionReady: boolean
    capture: () => RevenantChatTranslationRecoverySnapshot
    shouldDisplayTranslation: (
        snapshot: RevenantChatTranslationRecoverySnapshot,
        options: {
            data: string
            translated: boolean
            translationCacheOnly?: boolean
            streaming: boolean
            autoTranslationSuppressed?: boolean
            lastOutputAutoTranslationEligible?: boolean
            parseMarkdown: ParseMessageMarkdown
        },
    ) => Promise<boolean>
    waitForResult: (
        snapshot: RevenantChatTranslationRecoverySnapshot,
        onSnapshot?: (text: string) => void,
    ) => Promise<boolean>
    acknowledgeResolved: (
        snapshot: RevenantChatTranslationRecoverySnapshot,
    ) => Promise<void>
}

export interface RevenantChatTranslationRecoveryContext {
    trackSnapshot: () => void
}

export function createRevenantChatTranslationRecoveryContext(): RevenantChatTranslationRecoveryContext {
    const trackRecoverableTranslations = createSubscriber((update) =>
        subscribeRecoverableTranslations(update)
    )
    return { trackSnapshot: trackRecoverableTranslations }
}

export function createRevenantChatTranslationRecovery(options: {
    getTarget: () => RevenantChatMessageTranslationTarget | null
    translationCache: RevenantTranslationCache
    getContext?: () => RevenantChatTranslationRecoveryContext | undefined
    getScope?: () => RevenantChatTranslationRecoveryScope | null | undefined
}): RevenantChatTranslationRecovery {
    let fallbackContext: RevenantChatTranslationRecoveryContext | undefined
    let lastSnapshot: RevenantChatTranslationRecoverySnapshot | undefined

    function currentContext(): RevenantChatTranslationRecoveryContext {
        return options.getContext?.()
            ?? (fallbackContext ??= createRevenantChatTranslationRecoveryContext())
    }

    function currentScope(): RevenantChatTranslationRecoveryScope | null {
        const explicitScope = options.getScope?.()
        if (explicitScope !== undefined) return explicitScope
        const currentCharacter = DBState.db.characters[selIdState.selId]
        const currentChat = currentCharacter?.chats[getChatPage(currentCharacter)]
        return currentCharacter?.chaId && currentChat?.id
            ? {
                characterId: currentCharacter.chaId,
                roomId: currentChat.id,
            }
            : null
    }

    function capture(): RevenantChatTranslationRecoverySnapshot {
        currentContext().trackSnapshot()
        const scope = currentScope()
        const target = options.getTarget()
        const cacheKey = scope && target
            ? getRecoverableTranslationCacheKeyForTarget({ ...scope, target })
            : null
        const pending = cacheKey !== null
        if (
            lastSnapshot
            && lastSnapshot.pending === pending
            && lastSnapshot.cacheKey === cacheKey
            && lastSnapshot.scope?.characterId === scope?.characterId
            && lastSnapshot.scope?.roomId === scope?.roomId
            && lastSnapshot.target?.kind === target?.kind
            && lastSnapshot.target?.messageChatId === target?.messageChatId
            && lastSnapshot.target?.messageIndex === target?.messageIndex
            && lastSnapshot.target?.swipeId === target?.swipeId
        ) {
            return lastSnapshot
        }
        lastSnapshot = {
            pending,
            cacheKey,
            scope: scope ? { ...scope } : null,
            target: target ? { ...target } : null,
        }
        return lastSnapshot
    }

    async function shouldDisplayTranslation(
        snapshot: RevenantChatTranslationRecoverySnapshot,
        renderOptions: {
            data: string
            translated: boolean
            // Keep an active translation only while its source is still cached.
            translationCacheOnly?: boolean
            streaming: boolean
            autoTranslationSuppressed?: boolean
            lastOutputAutoTranslationEligible?: boolean
            parseMarkdown: ParseMessageMarkdown
        },
    ): Promise<boolean> {
        if (!DBState.db.translator || renderOptions.streaming) return false
        if (!renderOptions.data.trim()) return false
        if (renderOptions.translated) {
            return !renderOptions.translationCacheOnly
                || DBState.db.translatorType !== 'llm'
                || snapshot.pending
                || await hasCachedTranslation(snapshot, renderOptions)
        }
        if (renderOptions.autoTranslationSuppressed) return false
        if (!DBState.db.autoTranslate) return false

        const lastOutputOnly = DBState.db.autoTranslateLastOutputOnly === true
        const cachedOnly = DBState.db.autoTranslateCachedOnly === true
            && DBState.db.translatorType === 'llm'
        const lastOutputEligible = lastOutputOnly
            && renderOptions.lastOutputAutoTranslationEligible === true

        // Recoverable translations satisfy cached-only; either filter is enough.
        if (snapshot.pending) {
            return !lastOutputOnly && !cachedOnly
                || lastOutputEligible
                || cachedOnly
        }
        if (!lastOutputOnly && !cachedOnly) return true
        if (lastOutputEligible) return true
        if (!cachedOnly) return false
        return await hasCachedTranslation(snapshot, renderOptions)
    }

    async function hasCachedTranslation(
        snapshot: RevenantChatTranslationRecoverySnapshot,
        renderOptions: { data: string, parseMarkdown: ParseMessageMarkdown },
    ): Promise<boolean> {
        snapshot.cacheKey ??= getTranslationSourceKey(DBState.db.translateBeforeHTMLFormatting
            ? renderOptions.data
            : await renderOptions.parseMarkdown(renderOptions.data, 'pretranslate'))
        return await options.translationCache.get(snapshot.cacheKey) !== null
    }

    async function waitForResult(
        snapshot: RevenantChatTranslationRecoverySnapshot,
        onSnapshot?: (text: string) => void,
    ): Promise<boolean> {
        if (!snapshot.pending || !snapshot.cacheKey || !snapshot.scope) return true
        await recoverRevenantTranslationJobs(options.translationCache, {
            force: true,
            scope: snapshot.scope,
            target: snapshot.target,
            onSnapshot,
            cacheKey: snapshot.cacheKey,
        })
        return await options.translationCache.get(snapshot.cacheKey) !== null
    }

    async function acknowledgeResolved(
        snapshot: RevenantChatTranslationRecoverySnapshot,
    ): Promise<void> {
        if (
            !snapshot.pending
            || !snapshot.cacheKey
            || !snapshot.scope
            || await options.translationCache.get(snapshot.cacheKey) === null
        ) return
        acknowledgeRecoverableTranslation({
            cacheKey: snapshot.cacheKey,
            ...snapshot.scope,
        })
    }

    return {
        get pending() {
            return capture().pending
        },
        get inspectionReady() {
            currentContext().trackSnapshot()
            return DBState.db.translatorType !== 'llm'
                || currentScope() === null
                || isRecoverableTranslationSnapshotLoaded()
        },
        capture,
        shouldDisplayTranslation,
        waitForResult,
        acknowledgeResolved,
    }
}
