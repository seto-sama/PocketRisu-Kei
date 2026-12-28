import { expect, it } from 'vitest'
import { swipeText } from './swipeText'

it.each([
  ['## Part 1\n### "Dawn"\n\n\nRain fell.\n\n"Over here,"\n\nshe said.', '"Over here," she said.'],
  ['<details class="x-risu-thoughts">"plan"</details>\n# 1부\n\n<p>비가 왔다. “이쪽이야.”</p>', '“이쪽이야.”'],
  ['<Thoughts>"plan"</Thoughts>## Part 1\n\nRain fell.', 'Rain fell.'],
  ['## Part 1', '## Part 1'],
  ['<img src="a.png">\n\n<img src="b.png">', '<img src="a.png"> <img src="b.png">'],
])('previews %j from its first spoken line or body', (source, preview) => {
  expect(swipeText(source).preview).toBe(preview)
})

it('keeps searchable text on one line', () => {
  expect(swipeText('## Part 1\n\n\nA lantern.').text).toBe('## Part 1 A lantern.')
})
