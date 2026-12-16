import { expect, it, vi } from 'vitest'
import { ChatTokenizer, encodeWithTokenizer, tokenize } from './tokenizer'
import { readTokenizerAsset } from '../../server/tokenizerAssets.js'

vi.mock('./storage/database.svelte', () => ({ getCurrentCharacter: vi.fn() }))
vi.mock('./process/files/inlays', () => ({ supportsInlayImage: () => false }))
vi.mock('./parser/cbsParser', () => ({ risuChatParser: (text: string) => text }))
vi.mock('./process/models/modelString', () => ({
    getGenerationModelPreset: () => undefined,
    getModelPresetMetadata: () => ({}),
    getModelPresetTokenizer: () => 'tik',
}))

it('counts ordinary text and special token strings with o200k and its fallback identifiers', async () => {
    const text = '안녕하세요, 세계! Hello world.'
    for (const tokenizer of ['tik', 'mistral', 'novelai', 'llama', 'novellist', 'unknown']) {
        expect((await encodeWithTokenizer(text, tokenizer)).length).toBe(8)
    }
    expect((await encodeWithTokenizer('<|endoftext|>', 'tik')).length).toBe(7)
})

it('counts with the Gemma 3 vocabulary without adding special tokens', async () => {
    const config = (await readTokenizerAsset('token/gemma3/tokenizer.json', 'public')).toString('utf8')
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(config))
    try {
        const chat = new ChatTokenizer(0, 'noName', 'gemma')
        const content = '안녕하세요, 세계! Hello world.'
        expect(await tokenize(content)).toBe(8)
        expect(await chat.tokenizeChat({ role: 'user', content })).toBe(7)
        expect(await tokenize(content)).toBe(8)

        for (const [text, expected] of [
            ['', []],
            ['Hello world', [9259, 1902]],
            ['안녕하세요, 세계! Hello world.', [61659, 236764, 67195, 236888, 26352, 1902, 236761]],
            ['こんにちは世界', [85141, 12811]],
            ['  leading  trailing  ', [138, 26016, 138, 136697, 138]],
            ['\tfoo\nbar', [255968, 26537, 107, 2230]],
            ['😊 🧑‍💻', [240782, 236743, 247027, 237243, 244862]],
            ['<bos><eos><pad><start_of_turn>', [236820, 46757, 1798, 211827, 1798, 13039, 236813, 105]],
        ] as const) {
            expect(await encodeWithTokenizer(text, 'gemma')).toEqual(expected)
        }
    } finally {
        fetch.mockRestore()
    }
})
