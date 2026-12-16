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

it('evaluates dynamic wrappers independently for each message and pass', () => {
    let n = 0
    const render = formatPromptSlots(
        [
            { role: 'user', content: 'a' },
            { role: 'system', content: '' },
        ],
        '{{random}} {{slot}}',
        () => ++n + ' {{slot}}',
        'b',
    )
    expect(render().map(m => m.content)).toEqual(['1 a', '2 b'])
    expect(render().map(m => m.content)).toEqual(['3 a', '4 b'])
})
