import { expect, it } from 'vitest'
import { comparePromptCards, type PromptCard } from './promptDiff'

const card = (body: string): PromptCard => ({ type: 'plain', name: 'Title', header: 'Header', body })

it.each(['line', 'intraline'] as const)('counts card and line changes separately in %s mode', async style => {
    const result = await comparePromptCards(
        [card('before')],
        [card('after'), card('extra')],
        style,
        new AbortController().signal,
    )
    expect(result?.cardCounts).toEqual({ modifiedCount: 1, addedCount: 1, removedCount: 0 })
    expect(result?.counts).toEqual(
        style === 'line'
            ? { modifiedCount: 0, addedCount: 4, removedCount: 1 }
            : { modifiedCount: 1, addedCount: 3, removedCount: 0 },
    )
})

it('keeps card metadata aligned when a header moves into the body', async () => {
    const before = { ...card('old'), header: 'System prompt' }
    const after = { ...card('System prompt\nold'), header: 'User input' }
    const result = await comparePromptCards([before], [after], 'intraline', new AbortController().signal)
    expect(result?.parts[0].parts).toMatchObject([
        { k: 'same', role: 'name' },
        { k: 'modify', role: 'header', left: 'System prompt', right: 'User input' },
        { k: 'add', role: 'body', text: 'System prompt' },
        { k: 'same', role: 'body', text: 'old' },
    ])
})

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
