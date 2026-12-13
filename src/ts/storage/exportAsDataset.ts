import { JsonRecord, jsonRowsBlob } from '../jsonExport'
import { exportChatRows } from './chatProjections'
import { getDatabase } from "./database.svelte";
import { downloadFile } from "../globalApi.svelte";
import { alertError, notifySuccess } from "../alert.svelte";
import { language } from "src/lang";

async function* datasetEntries() {
    for await (const { owner, chat } of exportChatRows(getDatabase().characters)) {
        yield new JsonRecord({
            name: owner.name,
            description: owner.desc,
            chats: chat.message,
            lorebook: owner.globalLore,
        })
    }
}

export async function exportAsDataset() {
    try {
        await downloadFile('dataset.json', await jsonRowsBlob(datasetEntries()))
        notifySuccess(language.browserDownloadStarted)
    } catch (error) {
        alertError(error)
    }
}
