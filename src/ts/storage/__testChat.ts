import type { Chat } from './chatTypes'

export function makeTestChat(overrides: Partial<Chat> = {}): Chat {
    return { message: [], note: '', name: 'test', localLore: [], id: 'c1', ...overrides }
}
