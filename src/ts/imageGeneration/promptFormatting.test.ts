import { describe, expect, it } from 'vitest'
import { formatComfyUIPrompt, formatNovelAIPrompt } from '../../../server/imagePromptFormatting.js'

describe('image generation prompt formatting', () => {
  it('converts weighted parentheses for NovelAI and unescapes literal parentheses', () => {
    expect(
      formatNovelAIPrompt(
        '(@toriyama_akira : +.6), (masterpiece:1.2), (artist:toriyama_akira (touhou)), \\(literal\\)',
      ),
    ).toBe('+.6::@toriyama_akira::, 1.2::masterpiece::, (artist:toriyama_akira (touhou)), (literal)')
    expect(formatNovelAIPrompt('(@toriyama_akira:0.6)', true)).toBe('0.6::artist:toriyama_akira::')
  })

  it('converts NAI weights for ComfyUI and escapes only literal parentheses', () => {
    expect(
      formatComfyUIPrompt(
        '0.9::artist:toriyama_akira {touhou}::, (masterpiece:1.3), (@toriyama_akira:0.6), (artist:toriyama_akira (touhou)), \\(literal\\)',
      ),
    ).toBe(
      '(artist:toriyama_akira {touhou}:0.9), (masterpiece:1.3), (@toriyama_akira:0.6), \\(artist:toriyama_akira \\(touhou\\)\\), \\(literal\\)',
    )
    expect(formatComfyUIPrompt('0.6::artist:toriyama_akira::', true)).toBe('(@toriyama_akira:0.6)')
    expect(formatComfyUIPrompt('0.6::artist:toriyama_akira::')).toBe('(artist:toriyama_akira:0.6)')
  })
})
