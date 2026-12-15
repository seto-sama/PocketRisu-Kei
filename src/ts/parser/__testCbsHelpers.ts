import fc from 'fast-check'
import { vi } from 'vitest'
import { DBState } from '../stores.svelte'

vi.mock(
    import('../storage/database.svelte'),
    () =>
        ({
            pocketKeiVer: '1234.5.67',
            getCurrentCharacter: () => ({}),
            getDatabase: () => ({}),
        }) as typeof import('../storage/database.svelte'),
)

vi.mock(import('../globalApi.svelte'), () => ({
    aiWatermarkingLawApplies: () => false,
    getFileSrc: () => Promise.resolve(''),
}))

vi.mock(import('../stores.svelte'), () => {
    const selIdState = { selId: 0 }
    return {
        DBState: {
            db: {
                characters: [{ chats: [{ scriptstate: {} }], defaultVariables: '' }],
                globalChatVariables: {},
                templateDefaultVariables: '',
            },
        },
        selIdState,
        selectCharacter: (id: number) => {
            selIdState.selId = id
        },
    } as unknown as typeof import('../stores.svelte')
})

export const cbs = (op: string, ...args: string[]): string =>
    `{{${op}${args.length > 0 ? '::' : ''}${args.join('::')}}}`

export const resetChatVariables = (): void => {
    for (const char of DBState.db.characters) {
        for (const chat of char.chats) {
            chat.scriptstate = {}
        }
        char.defaultVariables = ''
    }

    DBState.db.globalChatVariables = {}
    DBState.db.templateDefaultVariables = ''
}

const trimVarPrefix = (key: unknown): string => {
    if (typeof key !== 'string') {
        return 'null'
    }

    if (key.startsWith('$')) {
        return key.slice(1)
    }

    if (key.startsWith('toggle_')) {
        return key.slice('toggle_'.length)
    }

    return 'null'
}

export function echoVariableNames() {
    const variables = new Proxy({}, { get: (_, key) => trimVarPrefix(key) })
    DBState.db.characters[0].chats[0].scriptstate = variables
    DBState.db.globalChatVariables = variables
}

const validCBSArgRegExp = /^[^#:{}\r\n]+$/
export const validCBSArgProp = fc.oneof(
    fc.stringMatching(validCBSArgRegExp),
    fc.string({ unit: 'grapheme' }).filter(s => validCBSArgRegExp.test(s)),
)
