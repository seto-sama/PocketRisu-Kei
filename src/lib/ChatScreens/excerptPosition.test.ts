// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { findExcerpt } from './excerptPosition'

function body(html: string) {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

describe('finding a search excerpt in a rendered message', () => {
  it('ignores the markup and case that differ from the stored text', () => {
    const root = body('<p>She said <em>“Old</em> <b>Lantern”</b>, twice.</p>')
    const range = findExcerpt(root, { before: 'She said *"', match: 'old lantern', after: '"*, twice.' })
    expect(range?.toString()).toBe('Old Lantern')
  })

  it('picks the occurrence with the same surroundings', () => {
    const root = body('<p>a lantern here</p><p>the lantern glows</p><p>the lantern fell</p>')
    const find = (before: string, after: string) =>
      findExcerpt(root, { before, match: 'lantern', after })?.startContainer.textContent
    expect(find('…the ', ' **fell**')).toBe('the lantern fell')
    expect(find('', '')).toBe('a lantern here')
  })
})
