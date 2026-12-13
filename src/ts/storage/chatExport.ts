import { prepareBookmarkExport } from '../bookmarks/bookmarkService.svelte'
import { JsonRecord, jsonRowsBlob } from '../jsonExport'
import { exportChatRows } from './chatProjections'
import type { character } from './database.svelte'

export async function allChatsBlob(char: character, onProgress?: (done: number) => void) {
    const { compatible, tags } = await prepareBookmarkExport(char.chaId, char.chats)
    async function* rows() {
        let done = 0
        for await (const { chat } of exportChatRows([char])) {
            yield new JsonRecord(compatible(chat))
            onProgress?.(++done)
        }
    }
    return jsonRowsBlob(rows(), {
        type: 'risuAllChats',
        ver: 2,
        folders: char.chatFolders ?? [],
        bookmarkTags: tags,
    })
}
