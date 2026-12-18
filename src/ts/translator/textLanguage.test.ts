// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { isTextLikelyDifferentFromUiLanguage } from './textLanguage'

describe('isTextLikelyDifferentFromUiLanguage', () => {
  it('compares Korean and Latin messages with the Korean UI', () => {
    expect(isTextLikelyDifferentFromUiLanguage('안녕하세요! 오늘은 좋은 날이에요.', 'ko')).toBe(false)
    expect(isTextLikelyDifferentFromUiLanguage('Hello! Today is a lovely day.', 'ko')).toBe(true)
  })

  it('excludes chain-of-thought blocks from the dominant-script decision', () => {
    expect(
      isTextLikelyDifferentFromUiLanguage(
        '<Thoughts>한국어로 작성된 아주 길고 자세한 생각의 사슬입니다.</Thoughts>Hello!',
        'ko',
      ),
    ).toBe(true)
    expect(
      isTextLikelyDifferentFromUiLanguage(
        '<Thoughts>A very long chain of thought written entirely in English.</Thoughts>안녕하세요!',
        'ko',
      ),
    ).toBe(false)
    expect(
      isTextLikelyDifferentFromUiLanguage(
        '<think>English provider reasoning that must be ignored.</think>반가워요!',
        'ko',
      ),
    ).toBe(false)
  })

  it('excludes CBS tokens, including nested tokens, from the decision', () => {
    expect(isTextLikelyDifferentFromUiLanguage('{{inlayed::english-image-name}}안녕하세요!', 'ko')).toBe(false)
    expect(
      isTextLikelyDifferentFromUiLanguage(
        '{{join::{{inlayed::english-image-name}}::English separator}}반가워요!',
        'ko',
      ),
    ).toBe(false)
    expect(isTextLikelyDifferentFromUiLanguage('{{inlayed::한국어-이미지-이름}}Hello!', 'ko')).toBe(true)
  })
})
