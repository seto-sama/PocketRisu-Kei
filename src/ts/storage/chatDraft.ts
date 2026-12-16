import { forageStorage } from './autoStorage'
import { createDebouncedDraftWriter } from './draftPersistence'

// Separate keys preserve drafts across unmounts without re-uploading chat content.
// Serialize writes so a delayed save cannot resurrect a sent draft; sweep orphans at boot.

export interface ChatDraft {
    m: string
}

const PREFIX = 'drafts/'
const DEBOUNCE_MS = 800

export function chatDraftKey(chaId: string, chatId: string): string {
    return `${PREFIX}${chaId}/${chatId}`
}

// Cache draft keys per session so missing drafts need no storage round trip.
let draftKeys: Set<string> | null = null
let indexLoading: Promise<void> | null = null

async function ensureIndex(): Promise<void> {
    if (draftKeys) return
    if (!indexLoading) {
        indexLoading = forageStorage
            .keys(PREFIX)
            .then(keys => {
                draftKeys = new Set(keys)
            })
            .catch(() => {
                draftKeys = new Set()
            })
    }
    await indexLoading
}

// A lost write response can leave a server value absent from the local index.
const maybeSaved = new Set<string>()

// Draft write errors must not disrupt chatting.
let writeChain: Promise<void> = Promise.resolve()
function enqueue(op: () => Promise<void>): Promise<void> {
    writeChain = writeChain.then(() => op().catch(() => {}))
    return writeChain
}

async function persistSave(key: string, draft: ChatDraft): Promise<void> {
    if (!draft.m) {
        await persistRemove(key)
        return
    }
    await ensureIndex()
    const bytes = new TextEncoder().encode(JSON.stringify(draft))
    maybeSaved.add(key) // mark before the write: the server may keep it even if the response is lost
    await forageStorage.setItem(key, bytes)
    draftKeys!.add(key)
}

async function persistRemove(key: string): Promise<void> {
    await ensureIndex()
    if (!draftKeys!.has(key) && !maybeSaved.has(key)) return
    await forageStorage.removeItem(key)
    draftKeys!.delete(key)
    maybeSaved.delete(key)
}

interface PendingChatDraft {
    key: string
    draft: ChatDraft
}

const draftWriter = createDebouncedDraftWriter<PendingChatDraft>(
    ({ key, draft }) => enqueue(() => persistSave(key, draft)),
    DEBOUNCE_MS,
)

export async function loadChatDraft(chaId: string, chatId: string): Promise<ChatDraft | null> {
    if (!chaId || !chatId) return null
    const key = chatDraftKey(chaId, chatId)
    await ensureIndex()
    // Wait for writes so a quick leave-and-return does not read stale data.
    await writeChain
    if (!draftKeys!.has(key)) return null
    try {
        const buf = await forageStorage.getItem(key)
        if (!buf || buf.length === 0) return null
        const obj = JSON.parse(new TextDecoder().decode(buf))
        return { m: obj.m ?? '' }
    } catch {
        return null
    }
}

export function scheduleSaveChatDraft(chaId: string, chatId: string, draft: ChatDraft): void {
    if (!chaId || !chatId) return
    draftWriter.schedule({ key: chatDraftKey(chaId, chatId), draft })
}

export function flushChatDraft(chaId: string, chatId: string, draft: ChatDraft): Promise<void> {
    if (!chaId || !chatId) return Promise.resolve()
    return draftWriter.flush({ key: chatDraftKey(chaId, chatId), draft })
}

export function removeChatDraft(chaId: string, chatId: string): Promise<void> {
    if (!chaId || !chatId) return Promise.resolve()
    draftWriter.cancel()
    return enqueue(() => persistRemove(chatDraftKey(chaId, chatId)))
}

// Sweep at boot to cover every deletion path without per-delete cleanup.
export async function sweepOrphanDrafts(validKeys: Set<string>): Promise<void> {
    try {
        const keys = await forageStorage.keys(PREFIX)
        for (const key of keys) {
            if (validKeys.has(key)) continue
            enqueue(async () => {
                await forageStorage.removeItem(key)
                draftKeys?.delete(key)
            })
        }
    } catch {
        // best-effort: orphan drafts are harmless until the next sweep
    }
}
