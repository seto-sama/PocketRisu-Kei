import { type character, type Chat, getCurrentCharacter } from './storage/database.svelte'
import type { MultiModal, OpenAIChat } from './process/index.svelte'
import { supportsInlayImage } from './process/files/inlays'
import { risuChatParser } from './parser/cbsParser'
import { getGenerationModelPreset, getModelPresetMetadata, getModelPresetTokenizer } from './process/models/modelString'
import type { ModelPreset, RegistryTokenizer } from './preset/types'
import { getRecentChatToken } from './chatContextTokens'
import { createTokenEncoder, type EncodedTokens } from './tokenizerCore'
import { sleep } from './sleep'

const MAX_CACHE_SIZE = 1500

const encodeCache = new Map<string, EncodedTokens>()

function getCachedEncoding(key: string): EncodedTokens | undefined {
    const value = encodeCache.get(key)
    if (value === undefined) return undefined

    encodeCache.delete(key)
    encodeCache.set(key, value)
    return value
}

function setCachedEncoding(key: string, value: EncodedTokens): void {
    encodeCache.delete(key)
    encodeCache.set(key, value)

    if (encodeCache.size > MAX_CACHE_SIZE) {
        encodeCache.delete(encodeCache.keys().next().value!)
    }
}

export const tokenizerList = [
    ['tik', 'Tiktoken'],
    ['claude', 'Claude'],
    ['llama3', 'Llama3'],
    ['gemma', 'Gemma 3'],
    ['deepseek', 'DeepSeek'],
] as const

function getEffectiveRevenantTokenizer(): RegistryTokenizer {
    return getModelPresetTokenizer(getGenerationModelPreset('model'))
}

export const encodeWithTokenizer = createTokenEncoder({
    async loadTiktoken() {
        const [{ Tiktoken }, o200k] = await Promise.all([import('@dqbd/tiktoken'), import('src/etc/o200k_base.json')])
        return new Tiktoken(o200k.bpe_ranks, o200k.special_tokens, o200k.pat_str)
    },
    loadTokenizerConfig: async file => (await fetch('/' + file)).json(),
})

export function encode(data: string): Promise<EncodedTokens> {
    return encodeCached(data, getEffectiveRevenantTokenizer())
}

async function encodeCached(data: string, tokenizer: string): Promise<EncodedTokens> {
    const cacheKey = `${data}::${tokenizer}`
    const cachedResult = getCachedEncoding(cacheKey)
    if (cachedResult !== undefined) {
        return cachedResult
    }

    const result = await encodeWithTokenizer(data, tokenizer)
    setCachedEncoding(cacheKey, result)

    return result
}

export async function tokenize(data: string) {
    const encoded = await encode(data)
    return encoded.length
}

export async function tokenizeAccurate(data: string | null | undefined, consistantChar?: boolean) {
    data = risuChatParser((data ?? '').replace('{{slot}}', ''), {
        tokenizeAccurate: true,
        consistantChar: consistantChar,
    })
    const encoded = await encode(data)
    return encoded.length
}

export class ChatTokenizer {
    private chatAdditionalTokens: number
    private useName: 'name' | 'noName'
    private tokenizerOverride?: string

    constructor(chatAdditionalTokens: number, useName: 'name' | 'noName', tokenizerOverride?: string) {
        this.chatAdditionalTokens = chatAdditionalTokens
        this.useName = useName
        this.tokenizerOverride = tokenizerOverride
    }
    getRevenantSpec() {
        return {
            chatAdditionalTokens: this.chatAdditionalTokens,
            useName: this.useName,
            tokenizer: this.tokenizerOverride || getEffectiveRevenantTokenizer(),
        }
    }
    private encodeText(data: string) {
        return encodeCached(data, this.tokenizerOverride || getEffectiveRevenantTokenizer())
    }
    async tokenizeChat(
        data: OpenAIChat,
        args: {
            countThoughts?: boolean
        } = {},
    ) {
        let encoded = (await this.encodeText(data.content)).length + this.chatAdditionalTokens
        if (data.name && this.useName === 'name') {
            encoded += (await this.encodeText(data.name)).length + 1
        }
        if (data.multimodals && data.multimodals.length > 0) {
            for (const multimodal of data.multimodals) {
                encoded += await this.tokenizeMultiModal(multimodal)
            }
        }
        if (data.thoughts && data.thoughts.length > 0 && args.countThoughts) {
            for (const thought of data.thoughts) {
                encoded += (await this.encodeText(thought)).length + 1
            }
        }
        return encoded
    }
    tokenizeMultiModal(data: MultiModal) {
        if (!supportsInlayImage()) {
            return this.chatAdditionalTokens
        }
        if (getGenerationModelPreset('model')?.gptVisionQuality === 'low') {
            return 87
        }

        let encoded = this.chatAdditionalTokens
        let height = data.height ?? 0
        let width = data.width ?? 0
        const shortest = Math.min(width, height)
        if (shortest > 768) {
            width *= 768 / shortest
            height *= 768 / shortest
        }

        const chunkSize = Math.ceil(width / 512) * Math.ceil(height / 512)
        encoded += chunkSize * 2
        encoded += 85

        return encoded
    }
}

export function getModelPresetChatTokenizerConfig(preset: ModelPreset | undefined): {
    chatAdditionalTokens: number
    useName: 'name' | 'noName'
    tokenizer: RegistryTokenizer
} {
    const format = getModelPresetMetadata(preset).format
    const openAIStyle = format === 'openai-compatible' || format === 'openai-responses'
    return {
        chatAdditionalTokens: openAIStyle ? 5 : 3,
        useName: openAIStyle ? 'noName' : 'name',
        tokenizer: getModelPresetTokenizer(preset),
    }
}

export async function getCharToken(char?: character | null) {
    let persistant = 0
    let dynamic = 0

    if (!char) {
        const c = getCurrentCharacter()
        char = c
    }
    const basicTokenize = async (data: string) => {
        data = data.replace(/{{char}}/g, char.name).replace(/<char>/g, char.name)
        return await tokenize(data)
    }

    persistant += await basicTokenize(char.desc)
    for (const lore of char.globalLore) {
        const cont = lore.content
            .split('\n')
            .filter(line => {
                if (line.startsWith('@@')) {
                    return false
                }
                if (line === '') {
                    return false
                }
                return true
            })
            .join('\n')
        dynamic += await basicTokenize(cont)
    }

    return { persistant, dynamic }
}

export async function getChatToken(chat: Chat) {
    const preset = getGenerationModelPreset('model')
    const config = getModelPresetChatTokenizerConfig(preset)
    const tokenizer = new ChatTokenizer(config.chatAdditionalTokens, config.useName, config.tokenizer)
    // Large chats can monopolize the main thread even with an async tokenizer.
    let sliceStart = performance.now()
    return getRecentChatToken(chat, chat.message.length, {
        async tokenizeChat(message) {
            if (performance.now() - sliceStart > 16) {
                await sleep()
                sliceStart = performance.now()
            }
            return tokenizer.tokenizeChat(message)
        },
    })
}
