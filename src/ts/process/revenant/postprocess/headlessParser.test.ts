import { pocketKeiVer } from '../../../version'
import { describe, expect, it } from 'vitest'
import type { RevenantPostprocessRecipe } from '../types'
import { createRevenantRenderer } from './headlessParser'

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
        } as RevenantPostprocessRecipe['character'],
        chat: {
            id: 'room-1',
            note: '',
            name: 'Room',
            localLore: [],
            message: [
                { role: 'user', data: 'Hello', chatId: 'message-1' },
                { role: 'char', data: 'Hi', chatId: 'message-2' },
            ],
            scriptstate: { $score: '3' },
        },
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

function render(text: string, input = recipe()) {
    return createRevenantRenderer(input, input.chat)(text)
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
        expect(render('{{user}}', input)).toBe('Global')
        expect(input.chat.bindedPersona).toBe('bound')

        input.database.showPersonaInSidebar = true
        expect(render('{{user}}', input)).toBe('Bound')
    })

    it('uses the persisted character, user, chat, and variable context', () => {
        const result = render('{{user}}/{{char}}: {{lastmessage}} score={{getvar::score}} mood={{getvar::mood}}')
        expect(result).toBe('Bob/Al: Hi score=3 mood=calm')
    })

    it('evaluates nested conditions and reusable functions like the browser parser', () => {
        const result = render(
            '{{#func greet who}}Hello {{arg::1}}{{/func}}' +
                '{{#when::1}}{{call::greet::Alice}} {{#when::0}}bad{{:else}}ok{{/when}}{{/when}}',
        )
        expect(result).toBe('Hello Alice ok')
    })

    it('evaluates toggle comparisons without hanging', () => {
        expect(
            render(
                '{{#when::detail::tis::1}}on{{/when}}{{#when::detail::tisnot::1}}off{{/when}}' +
                    '{{#when::not::0}}!{{/when}}',
            ),
        ).toBe('on!')
    })

    it('reads current variables and lore on each render without leaking local functions', () => {
        const input = recipe()
        const render = createRevenantRenderer(input, input.chat)
        const text = '{{getvar::score}}/{{arraylength::{{lorebook}}}}/{{arraylength::{{worldinfo}}}}'
        expect(render('{{#func key}}local{{/func}}{{call::key}} ' + text)).toBe('local 3/0/0')
        input.chat.scriptstate = { $score: '8' }
        input.chat.localLore = [{ content: 'island' } as RevenantPostprocessRecipe['chat']['localLore'][number]]
        expect(render('{{call::key}} ' + text)).toBe('{{call::key}} 8/1/1')
    })

    it('uses the snapshotted model preset name for model metadata', () => {
        const input = recipe()
        input.modelPreset = { name: 'Bound Preset' }

        expect(render('{{metadata::modelname}}', input)).toBe('Bound Preset')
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

        expect(render('{{prefill_supported}}', input)).toBe(expected)
    })
})

it('reports the Kei release version in server CBS metadata', () => {
    expect(render('{{metadata::version}}/{{metadata::majorversion}}')).toBe(
        `${pocketKeiVer}/${pocketKeiVer.split('.')[0]}`,
    )
})
