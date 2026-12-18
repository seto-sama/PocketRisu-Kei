import { describe, expect, it } from 'vitest'
import { extractLuaLlmInlays, normalizeLuaLlmPrompt } from './luaLlmCore'

describe('Lua LLM normalization', () => {
  it('normalizes prompt roles and content', () => {
    expect(
      normalizeLuaLlmPrompt(
        JSON.stringify([
          { role: 'sys', content: 'rules' },
          { role: 'char', content: 'answer' },
          { role: 'unknown', content: 3 },
        ]),
      ),
    ).toEqual([
      { role: 'system', content: 'rules' },
      { role: 'assistant', content: 'answer' },
      { role: 'assistant', content: '3' },
    ])
  })

  it('extracts supported multimodal references from message content', () => {
    expect(
      extractLuaLlmInlays({
        role: 'assistant',
        content: 'a{{inlay::skip}}b{{inlayeddata::keep}}',
      }),
    ).toEqual({ content: 'ab', inlayIds: ['keep'] })
  })
})
