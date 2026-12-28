// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { readDom } from './screen'

it('reads rendered elements of the chat area only', () => {
  document.body.innerHTML = `
    <input class="key" value="private">
    <div class="risu-local-stack"><div data-chat-index="3">
      <p class="x-risu-box" style="color: red">${'text '.repeat(1000)}</p>
      <img class="x-risu-box" src="data:image/png;base64,${'A'.repeat(500)}">
    </div></div>`
  const read = (selector: string) => JSON.parse(readDom({ selector, styles: ['color'] }))
  expect(read('.key')).toMatchObject({ count: 0, elements: [] })
  const { count, elements } = read('.x-risu-box')
  expect(count).toBe(2)
  expect(elements[0]).toMatchObject({ message: '3', styles: { color: 'red' }, htmlLength: expect.any(Number) })
  expect(elements[1].html).not.toContain('AAAA')
})
