// Centralized regex for matching inlay tokens in chat content.
// Used by both renderer/parsers and summarization sanitizers.
import { inlayTokenRegex } from '../../../shared/contentReferences.mjs';
export { inlayTokenRegex };
export const INLAY_VIEWER_ID_ATTRIBUTE = 'data-inlay-viewer-id';
export const INLAY_ID_ATTRIBUTE = 'data-inlay-id';

const firstInlayTokenRegex = new RegExp(inlayTokenRegex.source);

export function getFirstInlayId(value: string): string | undefined {
    return firstInlayTokenRegex.exec(value)?.[2];
}

export function getInlayIds(data: string | readonly string[]): string[] {
    const sources = typeof data === 'string' ? [data] : data
    const ids = new Set<string>()
    for (const source of sources) {
        for (const match of source.matchAll(inlayTokenRegex)) {
            ids.add(match[2])
        }
    }
    return [...ids]
}

/** Canonicalize newly saved legacy display-only references without migrating stored chats. */
export function canonicalizeInlayTokens(value: string): string {
    return value.replace(inlayTokenRegex, (token, type: string, id: string) =>
        type === 'inlay' ? `{{inlayed::${id}}}` : token
    )
}
