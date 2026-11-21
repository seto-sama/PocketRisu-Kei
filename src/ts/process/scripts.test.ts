import { describe, expect, it, vi } from 'vitest'
import { writable } from 'svelte/store'
import type { character, Database, Message } from '../storage/database.svelte'

const mocks = vi.hoisted(() => ({ db: {} as Database }))

vi.mock(import('../storage/database.svelte'), () => ({
    getDatabase: () => mocks.db,
    getCurrentCharacter: () => null as unknown as character,
    getCurrentChat: () => null as never,
}))
vi.mock(import('../stores.svelte'), () => ({ selectedCharID: writable(0) }) as never)
vi.mock(import('../globalApi.svelte'), () => ({ downloadFile: vi.fn() }) as never)
vi.mock(import('../parser/parser.svelte'), () => ({ risuChatParser: (text: string) => text }) as never)
vi.mock(import('./modules'), () => ({ getModuleRegexScripts: () => [], getModuleTriggers: () => [] }) as never)
vi.mock(import('./scriptings'), () => ({ hasLuaEditListener: () => false, runLuaEditTrigger: vi.fn() }) as never)
vi.mock(import('./triggers'), () => ({ runTrigger: vi.fn() }) as never)

import { previewOutputScripts } from './scripts'

describe('previewOutputScripts', () => {
    it('applies @@inject to the preview without touching the stored reroll message', async () => {
        const streaming: Message = {
            role: 'char', data: 'draft', swipes: ['previous', 'draft'], swipeId: 1,
        }
        const char = {
            chaId: 'character-1',
            chatPage: 0,
            chats: [{ message: [streaming] }],
            customscript: [{ type: 'editoutput', in: 'secret', out: '@@inject', flag: 'g', ableFlag: true }],
        } as unknown as character
        mocks.db = { presetRegex: [], characters: [char] } as unknown as Database

        const preview = await previewOutputScripts(char, 'draft secret', 0)

        expect(preview).toBe('draft ')
        expect(streaming).toMatchObject({ data: 'draft', swipes: ['previous', 'draft'] })
    })
})
