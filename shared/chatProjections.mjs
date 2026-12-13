import { getInlayIds } from './contentReferences.mjs'

export const chatProjectionBatchSize = 64

function* messageTexts(messages) {
    for (const message of messages) {
        if (typeof message?.data === 'string') yield message.data
    }
}

export const chatProjections = {
    hypaSummaries: chat => (chat.hypaV3Data?.summaries ?? []).map(summary => summary.text).filter(text => text?.trim()),
    modelBinding: chat => chat.modelBinding === undefined ? {} : { modelBinding: chat.modelBinding },
    persona: chat => chat.bindedPersona ? [chat.bindedPersona] : [],
    inlays: chat => getInlayIds(messageTexts(chat.message ?? [])),
}
