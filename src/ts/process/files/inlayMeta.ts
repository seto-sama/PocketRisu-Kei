import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { getCurrentCharacter } from '../../storage/database.svelte'
import { normalizeInlayMeta, type InlayAssetMeta } from '../../storage/inlayInfo'
import { getInlayInfo, updateInlayInfo } from './inlayInfo'
export type { ImagePresetMetadata, InlayAssetMeta } from '../../storage/inlayInfo'

export async function setInlayMeta(id: string, meta: InlayAssetMeta): Promise<void> {
    await updateInlayInfo(id, { meta })
}

export async function getInlayMeta(id: string): Promise<InlayAssetMeta | null> {
    return normalizeInlayMeta((await getInlayInfo(id))?.meta) ?? null
}

export function buildInlayMeta(existingMeta?: InlayAssetMeta | null): InlayAssetMeta {
    const now = Date.now()
    const currentChar = getCurrentCharacter()
    const currentCharId = typeof currentChar?.chaId === 'string' ? currentChar.chaId : undefined
    const currentChat = currentChar?.chats?.[getChatPage(currentChar)]
    const currentChatId = typeof currentChat?.id === 'string' ? currentChat.id : undefined

    return {
        createdAt: (existingMeta?.createdAt && existingMeta.createdAt > 0) ? existingMeta.createdAt : now,
        updatedAt: now,
        charId: (existingMeta?.charId && existingMeta.charId.length > 0) ? existingMeta.charId : currentCharId,
        chatId: (existingMeta?.chatId && existingMeta.chatId.length > 0) ? existingMeta.chatId : currentChatId,
        imageGeneration: existingMeta?.imageGeneration,
    }
}
