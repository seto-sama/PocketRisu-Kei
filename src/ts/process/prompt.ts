import { isDebugEnabled } from 'src/ts/debug'
import { tokenize, tokenizeAccurate } from '../tokenizer'
import { parseChatMLCore } from '../parser/chatMLCore'
import type { botPreset } from '../storage/database.svelte'

export type PromptItem =
    PromptItemPlain | PromptItemTyped | PromptItemChat | PromptItemAuthorNote | PromptItemChatML | PromptItemCache
export type PromptType = PromptItem['type']
export type PromptSettings = {
    assistantPrefill: string
    sendChatAsSystem: boolean
}

export type PromptRole = 'user' | 'bot' | 'system'

export interface PromptItemPlain {
    type: 'plain' | 'jailbreak'
    type2: 'normal' | 'globalNote' | 'main'
    text: string
    role: PromptRole
    name?: string
}

export interface PromptItemChatML {
    type: 'chatML'
    text: string
    name?: string
}

export interface PromptItemTyped {
    type: 'persona' | 'description' | 'lorebook' | 'postEverything' | 'memory'
    innerFormat?: string
    role?: PromptRole
    name?: string
}

export interface PromptItemAuthorNote {
    type: 'authornote'
    innerFormat?: string
    defaultText?: string
    role?: PromptRole
    name?: string
}

export interface PromptItemChat {
    type: 'chat'
    rangeStart: number
    rangeEnd: number | 'end'
    chatAsOriginalOnSystem?: boolean
    name?: string
}

export interface PromptItemCache {
    type: 'cache'
    name: string
    depth: number
    role: 'user' | 'assistant' | 'system' | 'all'
}

export async function tokenizePreset(prompts: PromptItem[], mode: 'parsed' | 'raw' = 'parsed') {
    const count = (text: string) =>
        mode === 'raw' ? tokenize(text.replace('{{slot}}', '')) : tokenizeAccurate(text, true)
    let total = 0
    for (const prompt of prompts) {
        switch (prompt.type) {
            case 'plain':
            case 'jailbreak': {
                total += await count(prompt.text)
                break
            }
            case 'persona':
            case 'description':
            case 'lorebook':
            case 'postEverything':
            case 'authornote':
            case 'memory': {
                if (prompt.innerFormat) {
                    total += await count(prompt.innerFormat)
                }
                break
            }
            case 'chatML': {
                // Parse only; count() renders CBS.
                for (const message of parseChatMLCore(prompt.text, text => text) ?? []) {
                    total += await count(message.content)
                }
                break
            }
        }
    }
    return total
}

function normalizeImportedPromptRole(role: unknown): PromptRole {
    if (role === 'user' || role === 'bot' || role === 'system') {
        return role
    }
    if (role === 'assistant' || role === 'char') {
        return 'bot'
    }
    return 'system'
}

export function detectPromptJSONType(text: string) {
    function notNull<T>(x: T | null): x is T {
        return x !== null && x !== undefined
    }

    try {
        const parsed = JSON.parse(text)
        if (
            notNull(parsed.chat_completion_source) &&
            Array.isArray(parsed.prompts) &&
            Array.isArray(parsed.prompt_order)
        ) {
            return 'STCHAT'
        } else if (notNull(parsed.temp) && notNull(parsed.rep_pen) && notNull(parsed.min_length)) {
            return 'PARAMETERS'
        }
    } catch {}
    return 'NOTSUPPORTED'
}

const typePriority = ['PARAMETERS', 'STCHAT']

export function stChatConvert(pre: {
    assistant_prefill?: string
    prompts: { identifier: string; content?: string; role?: unknown }[]
    prompt_order?: { order?: { identifier?: string; enabled?: boolean }[] }[]
}) {
    const promptTemplate = []

    function findPrompt(identifier: string) {
        return pre.prompts.find(p => p.identifier === identifier)
    }

    for (const prompt of pre?.prompt_order?.[0]?.order ?? []) {
        if (!prompt?.enabled) {
            continue
        }
        const p = findPrompt(prompt?.identifier ?? '')
        if (p) {
            switch (p.identifier) {
                case 'main': {
                    promptTemplate.push({
                        type: 'plain',
                        type2: 'main',
                        text: p.content ?? '',
                        role: normalizeImportedPromptRole(p.role),
                    })
                    break
                }
                case 'jailbreak':
                case 'nsfw': {
                    promptTemplate.push({
                        type: 'jailbreak',
                        type2: 'normal',
                        text: p.content ?? '',
                        role: normalizeImportedPromptRole(p.role),
                    })
                    break
                }
                case 'dialogueExamples':
                case 'charPersonality':
                case 'scenario': {
                    break
                }
                case 'chatHistory': {
                    promptTemplate.push({
                        type: 'chat',
                        rangeEnd: 'end',
                        rangeStart: 0,
                    })
                    break
                }
                case 'worldInfoBefore': {
                    promptTemplate.push({
                        type: 'lorebook',
                    })
                    break
                }
                case 'worldInfoAfter': {
                    break
                }
                case 'charDescription': {
                    promptTemplate.push({
                        type: 'description',
                    })
                    break
                }
                case 'personaDescription': {
                    promptTemplate.push({
                        type: 'persona',
                    })
                    break
                }
                default: {
                    if (isDebugEnabled()) {
                        console.debug(p)
                    }
                    promptTemplate.push({
                        type: 'plain',
                        type2: 'normal',
                        text: p.content ?? '',
                        role: normalizeImportedPromptRole(p.role),
                    })
                }
            }
        } else {
            if (isDebugEnabled()) {
                console.debug('Prompt not found', prompt)
            }
        }
    }
    if (pre?.assistant_prefill) {
        promptTemplate.push({
            type: 'postEverything',
        })
        promptTemplate.push({
            type: 'plain',
            type2: 'main',
            text: `{{#if {{prefill_supported}}}}${pre?.assistant_prefill}{{/if}}`,
            role: 'bot',
        })
    }

    return promptTemplate
}

export type PromptConversionFile = {
    name: string
    content: string
    type: string
}

export function convertPromptFiles(files: PromptConversionFile[], presetTemplate: botPreset): botPreset {
    const preset = structuredClone(presetTemplate)
    preset.name = ''

    let type = ''

    files = files
        .filter(x => x.type !== 'NOTSUPPORTED')
        .sort((a, b) => {
            return typePriority.indexOf(a.type) - typePriority.indexOf(b.type)
        })

    if (files.length === 0) {
        throw new Error('Unsupported prompt preset format.')
    }

    if (files.findIndex(x => x.type === 'STCHAT') !== -1) {
        type = 'STCHAT'
    }

    let samplers: string[] = []

    for (let i = 0; i < files.length; i++) {
        const file = files[i]
        const data = JSON.parse(file.content)

        const getParam = (
            setname: keyof typeof preset,
            getname: string = '',
            arg: {
                multiplier?: number
            } = {},
        ) => {
            if (getname === '') {
                getname = setname
            }
            const multiplier = arg.multiplier ?? 1
            if (samplers.includes(getname)) {
                //@ts-expect-error dynamic key access on preset with value from parsed JSON
                preset[setname] = data[getname] * multiplier
            } else {
                //@ts-expect-error dynamic key assignment to preset, -1000 indicates unset sampler
                preset[setname] = -1000
            }
        }

        switch (file.type) {
            case 'PARAMETERS': {
                samplers = Array.isArray(data.samplers) ? data.samplers : []
                getParam('temperature', 'temp', { multiplier: 100 })
                getParam('top_p')
                getParam('top_k')
                getParam('top_a')
                getParam('min_p')
                getParam('repetition_penalty', 'rep_pen')
                getParam('frequencyPenalty', 'freq_pen', { multiplier: 100 })
                getParam('PresensePenalty', 'presence_penalty', { multiplier: 100 })
                break
            }
            case 'STCHAT': {
                samplers = Object.keys(data)
                getParam('temperature', 'temperature', { multiplier: 100 })
                getParam('top_p')
                getParam('top_k')
                getParam('top_a')
                getParam('min_p')
                getParam('repetition_penalty', 'repetition_penalty')
                getParam('frequencyPenalty', 'frequency_penalty', { multiplier: 100 })
                getParam('PresensePenalty', 'presence_penalty', { multiplier: 100 })
                const prompts = stChatConvert(data)
                preset.promptTemplate = prompts
                preset.name ||= data.name || 'Imported ST Preset'
            }
        }
    }

    if (type === 'STCHAT') {
        return preset
    }

    preset.promptTemplate = [
        {
            type: 'plain',
            type2: 'main',
            text: '',
            role: 'system',
        },
        {
            type: 'description',
        },
        {
            type: 'persona',
        },
        {
            type: 'lorebook',
        },
        {
            type: 'chat',
            rangeStart: 0,
            rangeEnd: 'end',
        },
        {
            type: 'authornote',
            role: 'system',
        },
        {
            type: 'plain',
            type2: 'globalNote',
            text: '',
            role: 'system',
        },
    ]

    preset.name ||= 'Converted from JSON'
    return preset
}
