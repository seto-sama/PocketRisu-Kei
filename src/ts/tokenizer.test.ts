import { expect, it, vi } from 'vitest'
import { ChatTokenizer, encodeWithTokenizer, tokenize } from './tokenizer'
import { readTokenizerAsset } from '../../server/tokenizerAssets.js'

vi.mock('./storage/database.svelte', () => ({ getCurrentCharacter: vi.fn() }))
vi.mock('./parser/cbsParser', () => ({ risuChatParser: (text: string) => text }))
vi.mock('./process/models/modelString', () => ({
  getGenerationModelPreset: () => undefined,
  getModelPresetMetadata: () => ({ tokenizer: 'gemma' }),
  getModelPresetTokenizer: () => 'tik',
}))

it('counts ordinary text and special token strings with o200k and its fallback identifiers', async () => {
  const text = '안녕하세요, 세계! Hello world.'
  for (const tokenizer of ['tik', 'mistral', 'novelai', 'llama', 'novellist', 'unknown']) {
    expect((await encodeWithTokenizer(text, tokenizer)).length).toBe(8)
  }
  expect((await encodeWithTokenizer('<|endoftext|>', 'tik')).length).toBe(7)
})

it('counts with the Gemma 4 vocabulary without adding special tokens', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async url => new Response((await readTokenizerAsset(String(url).slice(1), 'public')).toString('utf8')),
    )
  try {
    const chat = new ChatTokenizer(undefined, 0)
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
      ['<bos><eos><pad><start_of_turn>', [2, 1, 0, 236820, 3041, 236779, 1340, 236779, 887, 236813]],
    ] as const) {
      expect(await encodeWithTokenizer(text, 'gemma')).toEqual(expected)
    }
  } finally {
    fetch.mockRestore()
  }
})
