// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../storage/database.svelte'

const storeMocks = vi.hoisted(() => ({
  DBState: {
    db: {
      blockquoteStyling: true,
      cornerBracketStyling: false,
      customQuotes: false,
      unformatQuotes: false,
    } as Database,
  },
}))

vi.mock(import('../stores.svelte'), () => ({ DBState: storeMocks.DBState }) as never)

import { applyMarkdownToNode, renderHighlightableMarkdown } from './markdownRender'
import { codePlaceholder } from './codePlaceholder'

describe('quote styling', () => {
  beforeEach(() => {
    storeMocks.DBState.db.blockquoteStyling = true
    storeMocks.DBState.db.cornerBracketStyling = false
    storeMocks.DBState.db.customQuotes = false
    storeMocks.DBState.db.unformatQuotes = false
  })

  it.each([
    ['"Note (aside)"', 'quote2'],
    ['"Note [aside]"', 'quote2'],
    ['"Note {aside}"', 'quote2'],
    ['"Note（aside）"', 'quote2'],
    [`"'**bold**'"`, 'quote2'],
    ['"A full sentence."', 'blockquote2'],
    ['"A full sentence. (Translated.)"', 'blockquote2'],
    ['"A full sentence. *(Translated.)*"', 'blockquote2'],
    ['"(Only an aside.)"', 'quote2'],
  ])('styles %s as %s', async (source, mark) => {
    const rendered = await renderHighlightableMarkdown(source)
    expect(rendered).toContain(`risu-mark="${mark}"`)
    if (mark === 'quote2') expect(rendered).not.toContain('risu-mark="blockquote2"')
  })

  it('styles dialogue and blockquotes right after a closed block element', async () => {
    const rendered = await renderHighlightableMarkdown('<div translate="no">panel</div>\n"A line."\n> quote')
    expect(rendered).toContain('risu-mark="blockquote2"')
    expect(rendered).toContain('<blockquote>')
  })

  it('keeps HTML contents raw while styling following dialogue', async () => {
    const rendered = await renderHighlightableMarkdown('<div class="box">\n"안쪽"\n</div>\n"바깥입니다."')
    expect(rendered).toContain('"안쪽"')
    expect(rendered).toContain('risu-mark="blockquote2"')
  })

  it('highlights fenced code and {{codeblock}} output without escaping quotes twice', async () => {
    const rendered = await renderHighlightableMarkdown(
      `\`\`\`js\nconst a = 1\n\`\`\`\n\n${codePlaceholder('js', 'let b = "x"')}`,
    )
    expect(rendered.match(/hljs-keyword/g)).toHaveLength(2)
    expect(rendered).toContain('&quot;x&quot;')
    expect(rendered).not.toContain('&amp;')
  })
})

it('keeps translated emphasis inside its original paragraph', () => {
  const p = document.createElement('p')
  p.textContent = '**sample**'
  applyMarkdownToNode(p)
  expect(p.querySelector('strong')?.textContent).toBe('sample')
  expect(p.querySelector('p')).toBeNull()
})
