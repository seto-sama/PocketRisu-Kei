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

    it('renders quotes without automatic styling when formatting is off', async () => {
        storeMocks.DBState.db.unformatQuotes = true

        const rendered = await renderHighlightableMarkdown('"설명입니다."')

        expect(rendered).toContain('설명입니다.')
        expect(rendered).not.toContain('risu-mark=')
    })
})
