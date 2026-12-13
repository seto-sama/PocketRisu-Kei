import { getContext, setContext } from 'svelte'

export const chatBackgroundKey = Symbol('chatBackground')

interface ChatBackground {
    pending?: Promise<void>
}

export function provideChatBackground() {
    return setContext<ChatBackground>(chatBackgroundKey, {})
}

export function getChatBackground() {
    return getContext<ChatBackground | undefined>(chatBackgroundKey)
}
