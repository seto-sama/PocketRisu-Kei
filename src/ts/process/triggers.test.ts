import { beforeEach, expect, it, vi } from 'vitest'
import type { Chat, character } from '../storage/database.svelte'
import type { triggerEffectV2, triggerscript } from './triggerTypes'

const state = vi.hoisted(() => ({
    db: { characters: [] as character[] } as Record<string, unknown> & { characters: character[] },
    runtime: { currentTriggerId: null as string | null },
}))
vi.mock('../parser/cbsParser', () => ({ risuChatParser: (text: string) => text }))
vi.mock('../storage/database.svelte', () => ({ getDatabase: () => state.db }))
vi.mock('./triggerOrigin', () => ({
    resolveTriggerOrigin: () => ({ character: state.db.characters[0], chat: state.db.characters[0].chats[0] }),
}))
vi.mock('../stores.svelte', () => ({
    invalidateDisplay: vi.fn(),
    invalidateChatMessageRender: vi.fn(),
    triggerRuntime: state.runtime,
}))
vi.mock('../tokenizer', () => ({ tokenize: async (text: string) => text.length }))
vi.mock('../util', () => ({ parseKeyValue: () => [], sleep: async () => {} }))
vi.mock('../alert.svelte', () => ({}))
vi.mock('./memory/hypamemory', () => ({}))
vi.mock('./modules', () => ({ getModuleTriggers: () => [] }))
vi.mock('./command', () => ({ processMultiCommand: vi.fn() }))
vi.mock('./request/request', () => ({ requestChatData: vi.fn() }))
vi.mock('./scriptings', () => ({ runScripted: vi.fn() }))
vi.mock('./revenant/workflow/imageWorkflow', () => ({ generateImageThroughWorkflow: vi.fn() }))

function setup(type: triggerscript['type'], effect: triggerEffectV2[]) {
    const chat = { id: 'room', message: [], scriptstate: {} } as unknown as Chat
    const character = {
        chaId: 'char',
        chats: [chat],
        defaultVariables: '',
        triggerscript: [{ comment: '', type, conditions: [], effect }],
    } as unknown as character
    state.db = { characters: [character], templateDefaultVariables: '', globalChatVariables: {} }
    return { chat, character }
}

beforeEach(() => {
    state.runtime.currentTriggerId = null
})

it('edits request prompts and rejects unknown roles', async () => {
    const { chat, character } = setup('request', [
        { type: 'v2GetRequestState', index: '1', indexType: 'value', outputVar: 'text', indent: 0 },
        { type: 'v2SetRequestState', index: '0', indexType: 'value', value: 'text', valueType: 'var', indent: 0 },
        {
            type: 'v2SetRequestStateRole',
            index: '0',
            indexType: 'value',
            value: 'system',
            valueType: 'value',
            indent: 0,
        },
        { type: 'v2SetRequestStateRole', index: '1', indexType: 'value', value: 'tool', valueType: 'value', indent: 0 },
        { type: 'v2GetRequestStateLength', outputVar: 'count', indent: 0 },
    ])
    const tempVars: Record<string, string> = {}
    const result = await runTriggerFor(character, 'request', {
        chat,
        displayMode: true,
        tempVars,
        displayData: JSON.stringify([
            { role: 'user', content: 'first' },
            { role: 'assistant', content: 'second' },
        ]),
    })

    expect(JSON.parse(result.displayData)).toEqual([
        { role: 'system', content: 'second' },
        { role: 'assistant', content: 'second' },
    ])
    expect(tempVars).toEqual({ text: 'second', count: '2' })
})

it('keeps assignments to an outer local variable out of chat state', async () => {
    const { chat, character } = setup('output', [
        { type: 'v2DeclareLocalVar', var: 'sum', value: '1', valueType: 'value', indent: 0 },
        {
            type: 'v2IfAdvanced',
            source: 'sum',
            sourceType: 'var',
            target: '1',
            targetType: 'value',
            condition: '=',
            indent: 0,
        },
        { type: 'v2SetVar', var: 'sum', value: '2', valueType: 'value', operator: '+=', indent: 1 },
        { type: 'v2EndIndent', indent: 1 },
        { type: 'v2SetVar', var: 'saved', value: 'sum', valueType: 'var', operator: '=', indent: 0 },
    ])
    await runTriggerFor(character, 'output', { chat })

    expect(chat.scriptstate).toEqual({ $saved: '3' })
})

it('restores the trigger id when a display-only effect aborts an ordinary run', async () => {
    const { chat, character } = setup('output', [
        { type: 'v2GetDisplayState', outputVar: 'display', indent: 0 },
        { type: 'v2SetVar', var: 'after', value: 'yes', valueType: 'value', operator: '=', indent: 0 },
    ])
    state.runtime.currentTriggerId = 'outer'

    await expect(runTriggerFor(character, 'output', { chat, triggerId: 'inner' })).resolves.toBeUndefined()
    expect(state.runtime.currentTriggerId).toBe('outer')
    expect(chat.scriptstate).toEqual({})
})

async function runTriggerFor(...args: Parameters<typeof import('./triggers').runTrigger>) {
    const { runTrigger } = await import('./triggers')
    return runTrigger(...args)
}
