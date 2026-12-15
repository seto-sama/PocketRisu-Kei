import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
    return {
        DBState: {
            db: {
                characters: [
                    {
                        chats: [{ message: [] }],
                    },
                ],
            },
        },
        selIdState: { selId: 0 },
        risuChatParser: vi.fn((data: string) => `cbs:${data}`),
        processScriptFull: vi.fn(async (_char, data: string) => ({
            data: `regex:${data}`,
        })),
        translateHTML: vi.fn(async (html: string) => html),
        parseChatDisplayMessage: vi.fn((data: string) => `display:${data}`),
    }
})

vi.mock('src/ts/stores.svelte', () => ({
    DBState: mocks.DBState,
    selIdState: mocks.selIdState,
}))

vi.mock('src/ts/process/scripts', () => ({
    risuChatParser: mocks.risuChatParser,
    processScriptFull: mocks.processScriptFull,
    parseChatDisplayMessage: mocks.parseChatDisplayMessage,
}))

vi.mock('src/ts/process/memory/hypav3', () => ({
    getCurrentHypaV3Preset: () => ({
        settings: { processRegexScript: false },
    }),
}))

vi.mock('src/ts/alert.svelte', () => ({
    alertConfirm: vi.fn(),
}))

vi.mock('src/lang', () => ({
    language: {},
}))

vi.mock('src/ts/translator/translator', () => ({
    translateHTML: mocks.translateHTML,
}))

vi.mock('src/ts/util', () => ({
    getUserName: () => 'Persona',
}))

import { processHypaV3Message, translateChatMessage } from './utils'

describe('HypaV3 modal message processing', () => {
    beforeEach(() => {
        mocks.risuChatParser.mockClear()
        mocks.processScriptFull.mockClear()
    })

    it.each([
        ['user', 3, false],
        ['char', -1, true],
    ] as const)(
        'applies display-safe CBS to a %s message at index %i (first message: %s)',
        async (role, chatID, firstmsg) => {
            const result = await processHypaV3Message({ role, data: 'text' }, chatID, false)

            expect(result.data).toBe('cbs:text')
            expect(mocks.risuChatParser).toHaveBeenCalledWith(
                'text',
                expect.objectContaining({
                    chatID,
                    role,
                    rmVar: true,
                    cbsConditions: { chatRole: role, firstmsg },
                }),
            )
            expect(mocks.processScriptFull).not.toHaveBeenCalled()
        },
    )

    it('applies regex processing after CBS only when requested', async () => {
        const result = await processHypaV3Message({ role: 'char', data: 'text' }, 1, true)

        expect(result.data).toBe('regex:cbs:text')
        expect(mocks.processScriptFull).toHaveBeenCalledWith(
            mocks.DBState.db.characters[0],
            'cbs:text',
            'editprocess',
            1,
            { chatRole: 'char' },
        )
    })

    it("translates raw text under the chat's masked cache key", async () => {
        Object.assign(mocks.DBState.db, { translatorType: 'llm', translateBeforeHTMLFormatting: true })
        const tag = '<x-widget translate="no"></x-widget>'
        const message = { role: 'user' as const, data: `Hi\n${tag}` }
        mocks.translateHTML.mockResolvedValueOnce('Hallo\n<x-notrans n="0"></x-notrans>')

        const result = await translateChatMessage(message, 2, 'unused', false)

        expect(mocks.parseChatDisplayMessage).toHaveBeenCalledWith(message.data, {
            name: 'Persona',
            chatID: 2,
            cbsConditions: { firstmsg: false, chatRole: 'user' },
        })
        expect(mocks.translateHTML.mock.calls[0][0]).toBe('display:Hi\n<x-notrans n="0"></x-notrans>')
        expect(result).toBe(`Hallo\n${tag}`)
    })
})
