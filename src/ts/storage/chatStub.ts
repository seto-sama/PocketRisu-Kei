// Keep stub helpers Svelte-free for tests and re-export them for existing imports.
// Stubs exist only in persisted data; runtime chats use placeholders.
export interface ChatStub {
    id: string
    name: string
    lastDate?: number
    folderId?: string
    modules?: string[]
    _stub: true
}

// Legacy v1.4.x corruption can leave `_stub` on a full chat; treating it as a stub drops messages.
// Exclude hybrids so normal Chat paths preserve the payload and clear the corrupt flag.
export function isChatStub(chat: unknown): chat is ChatStub {
    if (chat == null || typeof chat !== 'object') return false
    const c = chat as Record<string, unknown>
    return c._stub === true && !Array.isArray(c.message)
}
