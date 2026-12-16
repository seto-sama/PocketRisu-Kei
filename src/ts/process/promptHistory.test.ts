import { expect, it } from 'vitest'
import { prepareHistoryCards } from './promptHistory'
import type { OpenAIChat } from './index.svelte'
import type { PromptItemChat } from './prompt'

const previous: OpenAIChat = { role: 'assistant', content: 'previous' }
const last: OpenAIChat = { role: 'user', content: 'latest', memo: 'turn' }
const history = [previous, last]
const trigger = { start: 'before', historyend: 'after', promptend: 'end' }
const all: PromptItemChat = { type: 'chat', rangeStart: 0, rangeEnd: 'end' }

it('inserts trigger instructions around the last turn without shifting split ranges', () => {
    const older = { ...all, rangeEnd: -1 }
    const latest = { ...all, rangeStart: -1 }
    const { cards, tail } = prepareHistoryCards([older, latest], history, last, false, trigger)
    expect(cards.get(older)).toEqual([previous])
    expect(cards.get(latest)).toEqual([
        { role: 'system', content: 'before' },
        last,
        { role: 'system', content: 'after' },
    ])
    expect(tail).toEqual([{ role: 'system', content: 'end' }])
})

it('keeps overlapping original and system ranges independent and skips trailing depth lore', () => {
    const original = { ...all, chatAsOriginalOnSystem: true }
    const lore: OpenAIChat = { role: 'assistant', content: 'lore' }
    const { cards } = prepareHistoryCards([all, original], [...history, lore], last, true, trigger)
    expect(cards.get(all)?.map(m => m.content)).toEqual(['assistant: previous', 'user: latest', 'assistant: lore'])
    expect(cards.get(original)?.map(m => m.content)).toEqual(['previous', 'before', 'latest', 'after', 'lore'])
    expect(cards.get(original)?.[2]).toMatchObject({ role: 'user', memo: 'turn' })
})

it('keeps trigger instructions in order when history is missing', () => {
    const { tail } = prepareHistoryCards([], [], undefined, false, trigger)
    expect(tail.map(m => m.content)).toEqual(['before', 'after', 'end'])
})
