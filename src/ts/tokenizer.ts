import { type character, type Chat, getCurrentCharacter } from './storage/database.svelte'
import type { MultiModal, OpenAIChat } from './process/index.svelte'
import { risuChatParser } from './parser/cbsParser'
import { getGenerationModelPreset, getModelPresetMetadata, getModelPresetTokenizer } from './process/models/modelString'
import type { ModelPreset } from './preset/types'
import { getRecentChatToken } from './chatContextTokens'
import { createTokenEncoder } from './tokenizerCore'
import { sleep } from './sleep'

export const tokenizerList = [
  ['tik', 'Tiktoken'],
  ['claude', 'Claude'],
  ['llama3', 'Llama3'],
  ['gemma', 'Gemma 3'],
  ['deepseek', 'DeepSeek'],
] as const

export const encodeWithTokenizer = createTokenEncoder({
  async loadTiktoken() {
    const { get_encoding } = await import('@dqbd/tiktoken')
    return get_encoding('o200k_base')
  },
  loadTokenizerConfig: async file => (await fetch('/' + file)).json(),
})

// Bound the text retained by the count cache, including long prompts.
const MAX_COUNT_ENTRIES = 1500
const MAX_COUNT_CHARS = 1024 * 1024
const tokenCounts = new Map<string, number>()
let cachedChars = 0

async function countTokens(data: string, tokenizer: string) {
  const key = `${tokenizer}::${data}`
  const cached = tokenCounts.get(key)
  if (cached !== undefined) {
    tokenCounts.delete(key)
    tokenCounts.set(key, cached)
    return cached
  }
  const count = (await encodeWithTokenizer(data, tokenizer)).length
  if (key.length > MAX_COUNT_CHARS || tokenCounts.has(key)) return count
  tokenCounts.set(key, count)
  cachedChars += key.length
  while (tokenCounts.size > MAX_COUNT_ENTRIES || cachedChars > MAX_COUNT_CHARS) {
    const oldest = tokenCounts.keys().next().value!
    tokenCounts.delete(oldest)
    cachedChars -= oldest.length
  }
  return count
}

export function tokenize(data: string, chat?: Chat) {
  return countTokens(data, getModelPresetTokenizer(getGenerationModelPreset('model', chat)))
}

export async function tokenizeAccurate(data: string | null | undefined, consistantChar?: boolean) {
  data = risuChatParser((data ?? '').replace('{{slot}}', ''), {
    tokenizeAccurate: true,
    consistantChar: consistantChar,
  })
  return tokenize(data)
}

export class ChatTokenizer {
  readonly model: ReturnType<typeof getModelPresetMetadata>
  private readonly lowQuality: boolean
  private readonly chatAdditionalTokens: number
  private readonly useName: 'name' | 'noName'

  constructor(preset: ModelPreset | undefined, additionalTokens?: number) {
    this.model = getModelPresetMetadata(preset)
    this.lowQuality = preset?.gptVisionQuality === 'low'
    const openAI = this.model.format === 'openai-compatible' || this.model.format === 'openai-responses'
    this.chatAdditionalTokens = additionalTokens ?? (openAI ? 5 : 3)
    this.useName = openAI ? 'noName' : 'name'
  }
  getRevenantSpec() {
    return { chatAdditionalTokens: this.chatAdditionalTokens, useName: this.useName, tokenizer: this.model.tokenizer }
  }
  private countText(data: string) {
    return countTokens(data, this.model.tokenizer)
  }
  async tokenizeChat(
    data: OpenAIChat,
    args: {
      countThoughts?: boolean
    } = {},
  ) {
    let encoded = (await this.countText(data.content)) + this.chatAdditionalTokens
    if (data.name && this.useName === 'name') encoded += (await this.countText(data.name)) + 1
    if (data.multimodals && data.multimodals.length > 0) {
      for (const multimodal of data.multimodals) {
        encoded += await this.tokenizeMultiModal(multimodal)
      }
    }
    if (data.thoughts && data.thoughts.length > 0 && args.countThoughts) {
      for (const thought of data.thoughts) {
        encoded += (await this.countText(thought)) + 1
      }
    }
    return encoded
  }
  tokenizeMultiModal(data: MultiModal) {
    if (!this.model.vision) return this.chatAdditionalTokens
    if (this.lowQuality) return 87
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
        if (line.startsWith('@@')) return false
        if (line === '') return false
        return true
      })
      .join('\n')
    dynamic += await basicTokenize(cont)
  }
  return { persistant, dynamic }
}

export async function getChatToken(chat: Chat) {
  const tokenizer = new ChatTokenizer(getGenerationModelPreset('model', chat))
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
