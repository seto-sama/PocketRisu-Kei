import persistenceShape from './persistenceShape.json' with { type: 'json' }
import { assertUniqueEntityIds, EntityIdValidationError } from './entityIds.mjs'

export const chatMetadataFields = persistenceShape.chatMetadataFields
export const runtimeOnlyChatFields = persistenceShape.runtimeOnlyChatFields
export const optionalChatMetadataFields = chatMetadataFields.filter(field => field !== 'id' && field !== 'name')

export function assertChatIdentity(chat, chatId) {
    if (!chat || typeof chatId !== 'string' || !chatId || chat.id !== chatId || !Array.isArray(chat.message)) {
        throw new EntityIdValidationError('Chat must preserve its id and message list')
    }
    assertUniqueEntityIds(chat.message, 'chatId')
}

const CHAT_FIELD_PATH_RE = /^\/characters\/\d+\/chats\/\d+\/([^/]+)/

// Chat bodies use the chat endpoint; check `from` too to prevent move/copy aliases.
export function findChatInternalFieldOps(patch) {
    if (!Array.isArray(patch)) return []
    const violations = []
    for (const op of patch) {
        if (!op || typeof op !== 'object') continue
        for (const pointer of [op.path, op.from]) {
            const field = typeof pointer === 'string' ? pointer.match(CHAT_FIELD_PATH_RE)?.[1] : undefined
            if (field !== undefined && !chatMetadataFields.includes(field)) {
                violations.push({ op: op.op, path: op.path, field })
                break
            }
        }
    }
    return violations
}

/** Preserve key presence so explicit clears survive the metadata round trip. */
export function chatToStub(chat) {
    if (!chat) return chat
    if (chat._stub === true && !Array.isArray(chat.message)) return chat
    const stub = { id: chat.id ?? '', name: chat.name ?? '', _stub: true }
    for (const field of optionalChatMetadataFields) {
        if (field in chat) stub[field] = chat[field]
    }
    return stub
}
