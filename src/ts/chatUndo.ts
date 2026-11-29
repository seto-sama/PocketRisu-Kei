import { language } from 'src/lang'
import { notifyError } from './alert.svelte'
import { recordPatchUndo, recordUndo } from './undo'
import { changeChatTo, createPersistedChat, requestImmediateSave } from './globalApi.svelte'
import { DBState, invalidateChatMessageRender, selIdState, selectCharacter } from './stores.svelte'
import type { Chat, Message, character } from './storage/database.svelte'
import { getChatPage, setChatPage } from './storage/chatSelection.svelte'
import { ensureChatHydrated, saveChatToServer } from './storage/chatStorage'
import { cloneChatValue, forgetDeletedChatState, markChatWorkingCopyDirty, type ChatWorkingCopyTarget } from './storage/chatWorkingCopy'
import { ensureMessageId } from './storage/messageIdentity'
import { setMessageContent } from './storage/messageContent'

function findCharacter(characterId: string) {
    const character = DBState.db.characters.find(item => item.chaId === characterId && !item.trashTime)
    if (!character) throw new Error(language.deletionUndoUnavailable)
    return character
}

function findChat(target: ChatWorkingCopyTarget) {
    const character = findCharacter(target.characterId)
    const chat = character.chats.find(chat => chat.id === target.chatId)
    if (!chat) throw new Error(language.deletionUndoUnavailable)
    if (chat.isStreaming) throw new Error(language.deletionDuringGeneration)
    return { character, chat }
}

async function loadChat(target: ChatWorkingCopyTarget) {
    const { character, chat } = findChat(target)
    await ensureChatHydrated(character, character.chats.indexOf(chat))
    const loaded = findChat(target)
    if (loaded.chat._placeholder) throw new Error(language.deletionUndoUnavailable)
    return loaded
}

function showChat(target: ChatWorkingCopyTarget) {
    selectCharacter(DBState.db.characters.indexOf(findCharacter(target.characterId)))
    changeChatTo(target.chatId)
}

export function deleteMessages(character: character, chat: Chat, index: number, count = 1): void {
    const target = { characterId: character.chaId, chatId: chat.id }
    findChat(target)
    // Adjacent messages need stable IDs to preserve insertion order on undo.
    chat.message.slice(Math.max(0, index - 1), index + count + 1).forEach(ensureMessageId)
    const messages = cloneChatValue(chat.message.slice(index, index + count))
    const before = chat.message[index - 1]?.chatId
    const after = chat.message[index + messages.length]?.chatId
    markChatWorkingCopyDirty(target.characterId, target.chatId)
    chat.message.splice(index, messages.length)
    recordUndo(async () => {
        const { chat } = await loadChat(target)
        const existing = new Set(chat.message.map(message => message.chatId))
        const removed = cloneChatValue(messages.filter(message => !existing.has(message.chatId)))
        const nextIndex = chat.message.findIndex(message => message.chatId === after)
        const previousIndex = chat.message.findIndex(message => message.chatId === before)
        const position = nextIndex >= 0 ? nextIndex : previousIndex >= 0 ? previousIndex + 1 : Math.min(index, chat.message.length)
        markChatWorkingCopyDirty(target.characterId, target.chatId)
        chat.message.splice(position, 0, ...removed)
        await requestImmediateSave({ chatTargets: [target], requireSuccess: true })
        showChat(target)
    }, messages.length === 1 ? language.messageRemoved : language.messagesRemoved.replace('{}', String(messages.length)))
    void requestImmediateSave({ chatTargets: [target] })
}

export async function deleteChat(characterId: string, chatId: string): Promise<void> {
    const target = { characterId, chatId }
    const owner = findCharacter(characterId)
    if (!owner.chats.some(chat => chat.id === chatId)) return
    if (owner.chats.length <= 1) throw new Error(language.errors.onlyOneChat)
    const { character, chat } = await loadChat(target)
    if (character.chats.length <= 1) throw new Error(language.errors.onlyOneChat)
    const index = character.chats.indexOf(chat)
    const snapshot = cloneChatValue(chat)
    forgetDeletedChatState(characterId, chatId)
    const selectedId = character.chats[getChatPage(character)]?.id
    character.chats.splice(index, 1)
    const nextId = selectedId === chatId ? character.chats[Math.min(index, character.chats.length - 1)].id : selectedId
    setChatPage(character, character.chats.findIndex(chat => chat.id === nextId))
    if (DBState.db.characters.indexOf(character) === selIdState.selId) changeChatTo(nextId)
    const saved = Promise.resolve(requestImmediateSave({ characterIds: [characterId], requireSuccess: true })).catch(notifyError)
    recordUndo(async () => {
        // Finish removal before recreating the same identity, including a failed save's retry.
        await saved
        await requestImmediateSave({ characterIds: [characterId], requireSuccess: true })
        const character = findCharacter(characterId)
        let chat = character.chats.find(chat => chat.id === chatId)
        if (!chat) {
            chat = cloneChatValue(snapshot)
            if (chat.folderId && !character.chatFolders?.some(folder => folder.id === chat.folderId)) chat.folderId = null
            forgetDeletedChatState(characterId, chatId)
            selectCharacter(DBState.db.characters.indexOf(character))
            await createPersistedChat(character, chat, Math.min(index, character.chats.length))
        } else {
            await saveChatToServer(characterId, character.chats.indexOf(chat), chatId, chat)
        }
        await requestImmediateSave({ characterIds: [characterId], requireSuccess: true })
        showChat(target)
    }, language.chatRemoved)
}

function contentState(message: Message) {
    return cloneChatValue({ data: message.data, swipes: message.swipes })
}

export function editMessageWithUndo(character: character, chat: Chat, message: Message, content: string) {
    if (message.data === content) return
    const target = { characterId: character.chaId, chatId: chat.id }
    const messageId = ensureMessageId(message).chatId
    const before = contentState(message)
    markChatWorkingCopyDirty(target.characterId, target.chatId)
    setMessageContent(message, content)
    function resolve() {
        const { chat } = findChat(target)
        const message = chat.message.find(item => item.chatId === messageId)
        if (!message) throw new Error(language.deletionUndoUnavailable)
        return { chat, message }
    }
    recordPatchUndo({
        before,
        after: contentState(message),
        prepare: async () => { await loadChat(target) },
        read: () => contentState(resolve().message),
        write: async (restored) => {
            const { chat, message } = resolve()
            markChatWorkingCopyDirty(target.characterId, target.chatId)
            message.data = restored.data
            if (restored.swipes) message.swipes = restored.swipes
            else delete message.swipes
            invalidateChatMessageRender(chat.message.indexOf(message))
            await requestImmediateSave({ chatTargets: [target], requireSuccess: true })
        },
        message: language.messageEdited,
    })
}
