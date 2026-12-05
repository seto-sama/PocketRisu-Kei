import { createEntityId } from './entityIds.mjs'

function blankCharacterFields() {
    return {
        name: '',
        firstMessage: '',
        desc: '',
        notes: '',
        chatFolders: [],
        bias: [],
        globalLore: [],
        type: 'character',
        utilityBot: false,
        lowLevelAccess: false,
        hideChatIcon: false,
        escapeOutput: false,
        customscript: [],
        exampleMessage: '',
        creatorNotes: '',
        systemPrompt: '',
        postHistoryInstructions: '',
        alternateGreetings: [],
        tags: [],
        creator: '',
        characterVersion: '',
        personality: '',
        scenario: '',
        firstMsgIndex: -1,
        replaceGlobalNote: '',
        triggerscript: [
            { comment: '', type: 'manual', conditions: [], effect: [{ type: 'v2Header', code: '', indent: 0 }] },
            { comment: 'New Event', type: 'manual', conditions: [], effect: [] },
        ],
        additionalText: '',
        additionalData: { tag: [], creator: '', character_version: '' },
        depth_prompt: { depth: 0, prompt: '' },
        backgroundHTML: '',
        backgroundCSS: '',
        creation_date: Date.now(),
    }
}

export function createBlankChat() {
    return { id: createEntityId(), message: [], note: '', name: 'Chat 1', localLore: [] }
}

export function fillCharacterDefaults(character, newChat = createBlankChat) {
    character.chaId ||= createEntityId()
    for (const [key, value] of Object.entries(blankCharacterFields())) {
        if (character[key] === undefined || character[key] === null) character[key] = value
    }
    if (!Array.isArray(character.chats) || character.chats.length === 0) character.chats = [newChat()]
    return character
}
