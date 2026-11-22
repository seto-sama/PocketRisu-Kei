import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../storage/database.svelte'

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

vi.mock(import('../../stores.svelte'), () => ({ DBState: storeMocks.DBState }) as never)

import { renderHighlightableMarkdown } from '../markdownRender'
import { codePlaceholder } from '../codePlaceholder'

describe('quote styling', () => {
    beforeEach(() => {
        storeMocks.DBState.db.blockquoteStyling = true
        storeMocks.DBState.db.cornerBracketStyling = false
        storeMocks.DBState.db.customQuotes = false
        storeMocks.DBState.db.unformatQuotes = false
    })

    it.each([
        '설명(뭐시기)',
        '설명[뭐시기]',
        '설명{뭐시기}',
        '설명（뭐시기）',
    ])('keeps a bracket-ending quote inline: %s', async (content) => {
        const rendered = await renderHighlightableMarkdown(`"${content}"`)

        expect(rendered).toContain('risu-mark="quote2"')
        expect(rendered).not.toContain('risu-mark="blockquote2"')
    })

    it('keeps a quote ending in emphasized inner quote inline', async () => {
        const rendered = await renderHighlightableMarkdown(`"'**강조**'"`)

        expect(rendered).toContain('risu-mark="quote2"')
        expect(rendered).not.toContain('risu-mark="blockquote2"')
    })

    it('keeps sentence-ending punctuation styled as dialogue', async () => {
        const rendered = await renderHighlightableMarkdown('"설명입니다."')

        expect(rendered).toContain('risu-mark="blockquote2"')
    })

    it('styles dialogue and blockquotes right after a closed block element', async () => {
        const rendered = await renderHighlightableMarkdown('<div translate="no">상태창</div>\n"설명입니다."\n> 인용')

        expect(rendered).toContain('risu-mark="blockquote2"')
        expect(rendered).toContain('<blockquote>')
    })

    it('keeps HTML contents raw while styling following dialogue', async () => {
        const rendered = await renderHighlightableMarkdown('<div class="box">\n"안쪽"\n</div>\n"바깥입니다."')

        expect(rendered).toContain('"안쪽"')
        expect(rendered).toContain('risu-mark="blockquote2"')
    })

    it('styles a quote nested in the same kind of quote through its outer end', async () => {
        const rendered = await renderHighlightableMarkdown("'바깥 '안쪽' 끝'")

        expect(rendered).toContain('<mark risu-mark="quote1">‘바깥 <mark risu-mark="quote1">‘안쪽’</mark> 끝’</mark>')
    })

    it('styles dialogue that spans a line break', async () => {
        const rendered = await renderHighlightableMarkdown('"첫 줄\n둘째 줄."')

        expect(rendered).toContain('<mark risu-mark="blockquote2">“첫 줄<br>')
    })

    it('leaves highlighted code untouched by bracket styling', async () => {
        storeMocks.DBState.db.cornerBracketStyling = true

        const rendered = await renderHighlightableMarkdown('```js\n// 「주석」\n```')

        expect(rendered).toContain('// 「주석」')
        expect(rendered).not.toContain('risu-mark')
    })

    it('highlights fenced code and {{codeblock}} output without escaping quotes twice', async () => {
        const rendered = await renderHighlightableMarkdown(`\`\`\`js\nconst a = 1\n\`\`\`\n\n${codePlaceholder('js', 'let b = "x"')}`)

        expect(rendered.match(/hljs-keyword/g)).toHaveLength(2)
        expect(rendered).toContain('&quot;x&quot;')
        expect(rendered).not.toContain('&amp;')
    })

    it('renders HTML followed by text on bare carriage-return lines', async () => {
        const rendered = await renderHighlightableMarkdown('<div>x</div>\r**뒤**\r더')

        expect(rendered).toContain('<strong>뒤</strong>')
    })

    it('renders quotes without automatic styling when formatting is off', async () => {
        storeMocks.DBState.db.unformatQuotes = true

        const rendered = await renderHighlightableMarkdown('"설명입니다."')

        expect(rendered).toContain('설명입니다.')
        expect(rendered).not.toContain('risu-mark=')
    })
})
