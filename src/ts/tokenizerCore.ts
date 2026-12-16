import type { Tokenizer } from '@huggingface/tokenizers'
import type { Tiktoken } from '@dqbd/tiktoken'

export type EncodedTokens = number[] | Uint32Array | Int32Array

// JSON paths map to .zst assets; source/license notices: public/licenses/THIRD_PARTY_NOTICES.txt.
export const jsonTokenizerFiles: Readonly<Record<string, string>> = Object.freeze({
    claude: 'token/claude/claude.json',
    llama3: 'token/llama/llama3.json',
    // Modified Gemma 3 conversion preserves IDs/byte fallback (Transformers v4.50 merges).
    // Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0.
    gemma: 'token/gemma3/tokenizer.json',
    deepseek: 'token/deepseek/tokenizer.json',
})

export interface TokenizerSources {
    loadTiktoken(): Promise<Pick<Tiktoken, 'encode'>>
    loadTokenizerConfig(file: string): Promise<object>
}

// Bounded so interleaved tokenizers stay loaded without retaining every vocabulary.
function memoizeRecent<T>(load: (key: string) => Promise<T>, limit = 3) {
    const cache = new Map<string, Promise<T>>()
    return (key: string) => {
        let value = cache.get(key)
        if (value) cache.delete(key)
        else {
            value = load(key)
            const loaded = value
            loaded.catch(() => {
                if (cache.get(key) === loaded) cache.delete(key)
            })
        }
        cache.set(key, value)
        if (cache.size > limit) cache.delete(cache.keys().next().value!)
        return value
    }
}

export function createTokenEncoder(sources: TokenizerSources) {
    const tiktoken = memoizeRecent(() => sources.loadTiktoken())
    const jsonTokenizer = memoizeRecent(async (file): Promise<Tokenizer> => {
        const { Tokenizer } = await import('@huggingface/tokenizers')
        return new Tokenizer(await sources.loadTokenizerConfig(file), {})
    })

    return async function encodeWithTokenizer(text: string, tokenizer: string): Promise<EncodedTokens> {
        const file = Object.hasOwn(jsonTokenizerFiles, tokenizer) ? jsonTokenizerFiles[tokenizer] : undefined
        if (!file) return (await tiktoken('o200k_base')).encode(text, [], [])
        return (await jsonTokenizer(file)).encode(text, { add_special_tokens: false }).ids
    }
}
