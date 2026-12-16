import { expect, it, vi } from 'vitest'
import { createTokenEncoder } from './tokenizerCore'

vi.mock('@huggingface/tokenizers', () => ({
    Tokenizer: class {
        encode() {
            return { ids: [1] }
        }
    },
}))

it('keeps interleaved vocabularies loaded', async () => {
    const loadTokenizerConfig = vi.fn(async () => ({}))
    const encode = createTokenEncoder({ loadTiktoken: vi.fn(), loadTokenizerConfig })
    for (let i = 0; i < 2; i++) {
        for (const tokenizer of ['gemma', 'claude']) await encode('text', tokenizer)
    }
    expect(loadTokenizerConfig).toHaveBeenCalledTimes(2)
})
