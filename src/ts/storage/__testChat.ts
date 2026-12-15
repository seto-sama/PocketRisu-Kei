import type { Chat } from './database.svelte'

export function makeTestChat(overrides: Partial<Chat> = {}): Chat {
    return { message: [], note: '', name: 'test', localLore: [], id: 'c1', ...overrides }
}
