import type { Database } from './storage/database.svelte'
import { describe, expect, it, vi } from 'vitest'
import { defaultCBSRegisterArg, registerCBSMatchers, type RegisterCallback } from './cbs'
import { parseCbs } from './parser/cbsCore'

it('reuses serialization across aliases only while the evaluated arguments match', () => {
    const matchers = new Map<string, RegisterCallback>()
    const makeArray = vi.fn(defaultCBSRegisterArg.makeArray)
    const getGlobalChatVar = vi.fn().mockReturnValueOnce('a').mockReturnValueOnce('b')
    const env = {
        ...defaultCBSRegisterArg,
        matchers,
        makeArray,
        getGlobalChatVar,
        getSelectedCharacter: () => undefined,
    }
    registerCBSMatchers(matchers, env)
    const tag = '{{array::{{getglobalvar::key}}}}'
    expect(parseCbs(tag + '{{makearray::a}}' + tag, { db: {} as Database }, env)).toBe('["a"]["a"]["b"]')
    expect(makeArray).toHaveBeenCalledTimes(2)
})

describe('metadata CBS', () => {
    const context = { db: {} as Database, chatID: 0, chara: '', rmVar: false, cbsConditions: {} }
    it('reads chat macros from the room selected by the calling runtime', () => {
        const character = { chats: [{ message: [{ data: 'First room' }] }, { message: [{ data: 'Selected room' }] }] }
        const matchers = new Map<string, RegisterCallback>()
        registerCBSMatchers(matchers, {
            ...defaultCBSRegisterArg,
            getDatabase: () => ({ characters: [character] }) as Database,
            getChatPage: () => 1,
        })
        expect(matchers.get('lastmessage')!('', context, [], null)).toBe('Selected room')
    })

    it('uses the effective generation model label for modelname', () => {
        const matchers = new Map<string, RegisterCallback>()
        registerCBSMatchers(matchers, {
            ...defaultCBSRegisterArg,
            getDatabase: () => ({}) as Database,
            getGenerationModelString: () => 'Bound Preset',
            getGenerationModelMetadata: () => ({
                ...defaultCBSRegisterArg.getGenerationModelMetadata(),
                name: 'Bound Preset',
            }),
        })

        expect(matchers.get('metadata')!('', context, ['modelname'], null)).toBe('Bound Preset')
    })
})
