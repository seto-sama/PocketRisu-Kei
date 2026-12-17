import { expect, it, vi } from 'vitest'
import { formatPromptSlots, preparePromptBlock } from './promptBlocks'

it('reuses literal wrappers without interpreting the inserted body', () => {
  const parse = vi.fn((text: string) => text)
  const render = formatPromptSlots([{ role: 'system', content: '{{literal}}' }], '[{{slot}}]', parse)
  expect(render()[0].content).toBe('[{{literal}}]')
  expect(render()[0].content).toBe('[{{literal}}]')
  expect(parse).toHaveBeenCalledTimes(1)
})

it.each(['{{getvar::season}}', '{#legacy#}', '<Bot>', '<USER>', '<char>'])('refreshes %s between passes', source => {
  let value = 'winter'
  const render = preparePromptBlock(source, () => value)
  expect(render()).toBe('winter')
  value = 'spring'
  expect(render()).toBe('spring')
})
