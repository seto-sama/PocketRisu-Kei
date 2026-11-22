import type { Tokenizer } from '@huggingface/tokenizers'

export type EncodedTokens = number[] | Uint32Array | Int32Array

// Served from public/ in the browser and read from dist/ by the server.
const jsonTokenizerFiles: Readonly<Record<string, string>> = Object.freeze({
    claude: 'token/claude/claude.json',
    llama3: 'token/llama/llama3.json',
    gemma: 'token/gemma3/tokenizer.json',
    deepseek: 'token/deepseek/tokenizer.json',
})

export interface TokenizerSources {
    // The browser builds o200k from bundled ranks; Node uses tiktoken's own encoding data.
    loadTiktoken(): Promise<{ encode(text: string): EncodedTokens }>
    loadTokenizerConfig(file: string): Promise<object>
}

function memoizeUntilFailure<T>(load: (key: string) => Promise<T>) {
    const pending = new Map<string, Promise<T>>()
    return (key: string) => {
        let value = pending.get(key)
        if (!value) {
            value = load(key)
            pending.set(key, value)
            value.catch(() => {
                if (pending.get(key) === value) pending.delete(key)
            })
        }
        return value
    }
}

export function createTokenEncoder(sources: TokenizerSources) {
    const tiktoken = memoizeUntilFailure(() => sources.loadTiktoken())
    const jsonTokenizer = memoizeUntilFailure(async (file): Promise<Tokenizer> => {
        const { Tokenizer } = await import('@huggingface/tokenizers')
        return new Tokenizer(await sources.loadTokenizerConfig(file), {})
    })

    return async function encodeWithTokenizer(text: string, tokenizer: string): Promise<EncodedTokens> {
        const file = Object.hasOwn(jsonTokenizerFiles, tokenizer) ? jsonTokenizerFiles[tokenizer] : undefined
        // Names without a bundled vocabulary (tik, legacy and unknown stored names) count with o200k.
        if (!file) return (await tiktoken('o200k_base')).encode(text)
        return (await jsonTokenizer(file)).encode(text, { add_special_tokens: false }).ids
    }
}
