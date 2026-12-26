import { expect, it, vi } from 'vitest'
import { bergamotTranslate } from './bergamotTranslator'

vi.mock('@browsermt/bergamot-translator', async importOriginal => ({
  ...(await importOriginal<object>()),
  LatencyOptimisedTranslator: class {
    translate
    constructor(_options: object, backing: { getModels(request: object): Promise<unknown> }) {
      this.translate = async (request: object) => ({ target: { text: await backing.getModels(request) } })
    }
    async delete() {}
  },
}))

it('retries after registry failure and uses the newest complete Firefox release', async () => {
  const release = (version: string, parts: string[]) =>
    parts.map(fileType => ({
      version,
      fileType,
      fromLang: 'zh-Hans',
      toLang: 'zh-Hant',
      attachment: { filename: 'model.intgemm8.bin', location: version + '/' + fileType, hash: 'hash' },
    }))
  const data = [
    ...release('2', ['model', 'lex', 'vocab']),
    ...release('10', ['model', 'lex', 'srcvocab', 'trgvocab']),
    ...release('11', ['model', 'lex']),
  ]
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ data })),
  )
  try {
    await expect(bergamotTranslate('sample', 'zh', 'zh-TW', false)).rejects.toThrow('503')
    await expect(bergamotTranslate('sample', 'zh-CN', 'zh-TW', false)).resolves.toMatchObject([
      {
        files: {
          model: { name: 'https://firefox-settings-attachments.cdn.mozilla.net/10/model' },
          config: { 'gemm-precision': 'int8shiftAll' },
        },
      },
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})
