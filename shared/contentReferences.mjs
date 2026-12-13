/** @typedef {'inlay' | 'translation-cache'} ContentScanKind */
/** @typedef {ContentScanKind | 'translation'} ContentReferenceKind */

import { maskTranslationSource } from './translationMask.mjs';

export const inlayTokenRegex = /{{(inlay|inlayed|inlayeddata)::(.+?)}}/g;

/**
 * @param {string | Iterable<string>} data
 * @returns {string[]}
 */
export function getInlayIds(data) {
    const ids = new Set();
    for (const source of typeof data === 'string' ? [data] : data) {
        for (const match of source.matchAll(inlayTokenRegex)) ids.add(match[2]);
    }
    return [...ids];
}

function isContentScanKind(kind) {
    return kind === 'inlay' || kind === 'translation-cache';
}

/**
 * @param {ContentReferenceKind} kind
 * @param {(text: string) => string} [storageKey]
 */
export function createContentReferenceCollector(kind, storageKey) {
    if (kind === 'translation-cache' && !storageKey) throw new Error('Missing cache key encoder');
    if (kind !== 'translation' && !isContentScanKind(kind)) throw new Error('Invalid content reference kind');
    /** @type {Record<string, number>} */
    const refCounts = Object.create(null);
    /** @type {Set<string>} */
    const keys = new Set();
    const pattern = new RegExp(inlayTokenRegex.source, 'g');
    let totalMessages = 0;

    function addText(text, isComment = false) {
        if (typeof text !== 'string') return;
        if (kind !== 'inlay') {
            if (!isComment && text.trim()) {
                const source = maskTranslationSource(text).source;
                keys.add(storageKey ? storageKey(source) : source);
            }
        } else {
            for (const match of text.matchAll(pattern)) {
                refCounts[match[2]] = (refCounts[match[2]] ?? 0) + 1;
            }
        }
    }

    function addChat(chat) {
        if (chat?._placeholder) return;
        for (const message of chat?.message ?? []) {
            totalMessages++;
            addText(message.data, message.isComment);
            for (const swipe of message.swipes ?? []) addText(swipe, message.isComment);
        }
        for (const summary of chat?.hypaV3Data?.summaries ?? []) addText(summary.text);
        // Chat variables can hold inlay tokens, but they are not translation sources.
        if (kind === 'inlay') for (const value of Object.values(chat?.scriptstate ?? {})) addText(value);
    }

    function addCharacter(character) {
        addText(character.firstMessage);
        for (const greeting of character.alternateGreetings ?? []) addText(greeting);
        for (const chat of character.chats ?? []) addChat(chat);
    }

    function result() {
        const common = { kind, scannedAt: Date.now(), totalMessages };
        return kind === 'inlay'
            ? { ...common, refCounts }
            : { ...common, keys: [...keys] };
    }
    return { addCharacter, addChat, result };
}

/** Candidates are supplied by the caller; never enumerate server-only text/ids. */
export function validateReferenceCandidates(kind, candidates) {
    if (!isContentScanKind(kind) || !Array.isArray(candidates)
        || candidates.some(value => typeof value !== 'string')) {
        throw new Error('Invalid content reference candidates');
    }
}

export function matchContentReferences(result, candidates) {
    const keys = result.kind !== 'inlay' ? new Set(result.keys) : null;
    return {
        kind: result.kind,
        scannedAt: result.scannedAt,
        used: candidates.map(value => keys ? keys.has(value) : (result.refCounts[value] ?? 0) > 0),
    };
}

/** Reject incomplete responses rather than authorizing cleanup. */
export function validateContentReferences(value, kind, candidates) {
    validateReferenceCandidates(kind, candidates);
    if (value?.kind !== kind || !Number.isFinite(value.scannedAt)
        || !Array.isArray(value.used) || value.used.length !== candidates.length
        || value.used.some(used => typeof used !== 'boolean')) {
        throw new Error('Invalid content reference scan response');
    }
    // Reconstruct from known candidates to exclude unexpected server properties.
    const known = candidates.filter((_, index) => value.used[index]);
    return kind !== 'inlay'
        ? { kind, scannedAt: value.scannedAt, keys: known }
        : { kind, scannedAt: value.scannedAt, refCounts: Object.fromEntries(known.map(id => [id, 1])) };
}
