import { expect, it } from 'vitest'
import { comparePromptCards, type PromptCard } from './promptDiff'

const card = (body: string): PromptCard => ({ type: 'plain', name: 'Title', header: 'Header', body })

it('aligns similar lines around an insertion in a large replacement', async () => {
  const lines = Array.from({ length: 150 }, (_, i) => `Section ${i}: original`)
  const updated = lines.map(line => line + '!')
  updated.splice(25, 0, 'new')
  const result = await comparePromptCards(
    [card(lines.join('\n'))],
    [card(updated.join('\n'))],
    'intraline',
    new AbortController().signal,
  )
  expect(result?.counts).toEqual({ modifiedCount: 150, addedCount: 1, removedCount: 0 })
  expect(result?.parts[0].parts.filter(part => part.k === 'add')).toMatchObject([{ text: 'new' }])
})
