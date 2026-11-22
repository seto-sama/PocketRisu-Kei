import { expect, test, vi } from 'vitest'
import {
    convertInterfaceToSchema,
    getGeneralJSONSchema,
    resolveRequestedJSONSchema,
} from './jsonSchema'

vi.mock('src/ts/parser/cbsParser', () => ({ risuChatParser: (text: string) => text.replace('{{field}}', 'answer') }))
vi.mock('src/ts/storage/database.svelte', () => ({
    getDatabase: () => ({ jsonSchema: '{"type":"object","properties":{}}' }),
}))
vi.mock('src/ts/util', () => ({ jsonOutputTrimmer: (text: string) => text }))

test('converts an interface after resolving its CBS template', () => {
    const schema = convertInterfaceToSchema('interface Output {\n{{field}}: string;\n}')
    expect(schema.properties.answer).toEqual({ type: 'string' })
})

test('browser schema wrappers retain database defaults and exclusions', () => {
    expect(getGeneralJSONSchema()).toEqual({ type: 'object', properties: {} })
    expect(getGeneralJSONSchema('{"type":"string","description":"hidden"}', ['description']))
        .toEqual({ type: 'string' })
})

test('only resolves non-empty explicit or enabled global schemas', () => {
    expect(resolveRequestedJSONSchema(undefined, true, '')).toBeUndefined()
    expect(resolveRequestedJSONSchema('   ', true, '   ')).toBeUndefined()
    expect(resolveRequestedJSONSchema(undefined, false, '{"type":"object"}')).toBeUndefined()
    expect(resolveRequestedJSONSchema(undefined, true, '{"type":"object"}'))
        .toBe('{"type":"object"}')
    expect(resolveRequestedJSONSchema('{"type":"string"}', false, ''))
        .toBe('{"type":"string"}')
})
