import { describe, expect, it } from 'vitest'
import type { RevenantPostprocessRecipe } from '../types'
import { runRevenantOutputTransform } from './postprocess'

function recipe(): RevenantPostprocessRecipe {
    return {
        schemaVersion: 1,
        messageChatId: 'message-2',
        providerBackend: 'http',
        modelPreset: {},
        character: {
            type: 'character',
            chaId: 'character-1',
            name: 'Alice',
            chats: [],
            customscript: [
                {
                    type: 'editoutput',
                    in: 'Hello (.+)',
                    out: '{{char}} says: $1',
                    ableFlag: true,
                    flag: 'g',
                },
            ],
        } as RevenantPostprocessRecipe['character'],
        chat: {
            name: '',
            note: '',
            localLore: [],
            id: 'room-1',
            message: [
                { role: 'user', data: 'Hi', chatId: 'message-1' },
                { role: 'char', data: '', chatId: 'message-2' },
            ],
        },
        database: {
            presetRegex: [
                {
                    type: 'editoutput',
                    in: '\\[happy\\]',
                    out: '@@emo happy',
                    ableFlag: true,
                    flag: 'g',
                    comment: '',
                },
            ],
            templateDefaultVariables: '',
            globalChatVariables: {},
            username: 'Bob',
            userIcon: '',
            personaPrompt: '',
            selectedPersona: 0,
            personas: [],
            notification: false,
            ttsEnabled: false,
            ttsAutoSpeech: false,
        },
        modules: [],
        moduleRegexScripts: [],
        moduleTriggers: [],
    }
}

describe('revenant output transform', () => {
    it('runs persisted regex and CBS once over the terminal model output', () => {
        const result = runRevenantOutputTransform('Hello Bob [happy]', recipe())
        // The legacy @@emo directive is swallowed rather than written into the text.
        expect(result.text).toBe('Alice says: Bob [happy]')
        expect(result.errors).toEqual([])
    })

    it('renders CBS against the target message like browser output processing', () => {
        expect(runRevenantOutputTransform('{{chatindex}}:{{previoususerchat}}', recipe()).text).toBe('1:Hi')
    })

    it.each([
        ['1', '[a | b]'],
        ['0', ''],
    ])('wraps a regex match in a nested CBS condition (mode %s)', (mode, expected) => {
        const input = recipe()
        input.chat.scriptstate = { $mode: mode }
        input.character.customscript = [
            {
                type: 'editoutput',
                comment: '',
                in: '\\[.*\\]',
                ableFlag: true,
                flag: 'g',
                out: '{{#if {{equal::{{getvar::mode}}::1}}}}\n$&\n{{/if}}',
            },
        ]

        expect(runRevenantOutputTransform('[a | b]', input)).toMatchObject({ text: expected, errors: [] })
    })
})
