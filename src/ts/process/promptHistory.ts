import type { OpenAIChat } from './index.svelte'
import type { PromptItem, PromptItemChat } from './prompt'
import type { additonalSysPrompt } from './triggerTypes'

function selectRange(chats: OpenAIChat[], card: PromptItemChat) {
    if (card.rangeStart === -1000) return chats.slice()
    return chats.slice(card.rangeStart, card.rangeEnd === 'end' ? undefined : card.rangeEnd)
}

function asSystemMessage(chat: OpenAIChat): OpenAIChat {
    if (chat.role !== 'user' && chat.role !== 'assistant') return chat
    const { name, memo, ...rest } = chat
    const label = name?.startsWith('example_') ? name : chat.role
    return { ...rest, role: 'system', content: label + ': ' + chat.content }
}

export function prepareHistoryCards(
    template: PromptItem[],
    chats: OpenAIChat[],
    lastTurn: OpenAIChat | undefined,
    sendAsSystem: boolean,
    trigger?: additonalSysPrompt,
) {
    const cards = new Map<PromptItemChat, OpenAIChat[]>()
    const tail: OpenAIChat[] = []
    let target: OpenAIChat[] | undefined
    let index = -1

    // Select ranges before inserting trigger messages. Overlapping ranges share one insertion.
    for (const card of template) {
        if (card.type !== 'chat') continue
        const selected = selectRange(chats, card)
        const messages = sendAsSystem && !card.chatAsOriginalOnSystem ? selected.map(asSystemMessage) : selected
        cards.set(card, messages)
        if (lastTurn && (trigger?.start || trigger?.historyend)) {
            const position = selected.lastIndexOf(lastTurn)
            if (position !== -1) {
                target = messages
                index = position
            }
        }
    }

    // A template may omit the last turn or all history. Keep the instructions in that case.
    const destination = target ?? tail
    if (trigger?.historyend) destination.splice(index + 1, 0, { role: 'system', content: trigger.historyend })
    if (trigger?.start) destination.splice(Math.max(index, 0), 0, { role: 'system', content: trigger.start })
    if (trigger?.promptend) tail.push({ role: 'system', content: trigger.promptend })
    return { cards, tail }
}
