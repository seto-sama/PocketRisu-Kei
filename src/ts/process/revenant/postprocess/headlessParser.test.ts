import { pocketKeiVer } from '../../../version'
import { describe, expect, it } from 'vitest'
import type { RevenantPostprocessRecipe } from '../types'
import { renderRevenantTemplate } from './headlessParser'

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
            nickname: 'Al',
            defaultVariables: 'mood=calm',
            chats: [],
        } as any,
        chat: {
            id: 'room-1',
            message: [
                { role: 'user', data: 'Hello', chatId: 'message-1' },
                { role: 'char', data: 'Hi', chatId: 'message-2' },
            ],
            scriptstate: { $score: '3' },
        } as any,
        database: {
            presetRegex: [],
            templateDefaultVariables: '',
            globalChatVariables: { toggle_detail: '1' },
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

describe('revenant headless CBS parser', () => {
    it('ignores a hidden persona binding in the persisted context', () => {
        const input = recipe()
        input.chat.bindedPersona = 'bound'
        input.database.personas = [
            { id: 'global', name: 'Global' },
            { id: 'bound', name: 'Bound' },
        ]
        input.database.showPersonaInSidebar = false
        expect(renderRevenantTemplate('{{user}}', input).text).toBe('Global')
        expect(input.chat.bindedPersona).toBe('bound')

        input.database.showPersonaInSidebar = true
        expect(renderRevenantTemplate('{{user}}', input).text).toBe('Bound')
    })

    it('uses the persisted character, user, chat, and variable context', () => {
        const result = renderRevenantTemplate(
            '{{user}}/{{char}}: {{lastmessage}} score={{getvar::score}} mood={{getvar::mood}}',
            recipe(),
        )
        expect(result.text).toBe('Bob/Al: Hi score=3 mood=calm')
    })

    it('evaluates nested conditions and reusable functions like the browser parser', () => {
        const result = renderRevenantTemplate(
            '{{#func greet who}}Hello {{arg::1}}{{/func}}' +
                '{{#when::1}}{{call::greet::Alice}} {{#when::0}}bad{{:else}}ok{{/when}}{{/when}}',
            recipe(),
        )
        expect(result.text).toBe('Hello Alice ok')
    })

    it('evaluates toggle comparisons without hanging', () => {
        expect(
            renderRevenantTemplate(
                '{{#when::detail::tis::1}}on{{/when}}{{#when::detail::tisnot::1}}off{{/when}}' +
                    '{{#when::not::0}}!{{/when}}',
                recipe(),
            ).text,
        ).toBe('on!')
    })

    it('uses the snapshotted model preset name for model metadata', () => {
        const input = recipe()
        input.modelPreset = { name: 'Bound Preset' }

        expect(renderRevenantTemplate('{{metadata::modelname}}', input).text).toBe('Bound Preset')
    })

    it.each([
        ['Kimi', 'moonshotai', 'openai-compatible', {}, '1'],
        ['Claude', 'anthropic', 'anthropic-messages', {}, '0'],
        ['a Custom preset with hasPrefill', 'custom', 'custom', { customFlag_hasPrefill: true }, '1'],
    ])('reports prefill support for %s', (_label, providerBaseId, adapterKind, userValues, expected) => {
        const input = recipe()
        input.modelPreset = {
            name: 'Preset',
            userValues,
            profileSnapshot: {
                providerBaseId,
                adapterKind,
                modelId: 'model',
                schema: [],
                uiSchema: { groups: [], fields: [] },
            },
        }

        expect(renderRevenantTemplate('{{prefill_supported}}', input).text).toBe(expected)
    })
})

it('reports the Kei release version in server CBS metadata', () => {
    expect(renderRevenantTemplate('{{metadata::version}}/{{metadata::majorversion}}', recipe()).text).toBe(
        `${pocketKeiVer}/${pocketKeiVer.split('.')[0]}`,
    )
})
