import { describe, expect, it, vi } from 'vitest'
import type { OpenAIChat } from './index.svelte'
import { createPromptAssembler } from './promptAssembler'
import { clearRemovableUntilFits, trimOldestHistory } from './promptBudget'
import { prepareLorebookPrompts, type ActiveLorebook } from './promptLorebooks'

vi.mock('./lorebookPrompt', () => ({ renderLorebookContent: (text: string) => text }))

const message = (content: string, extra: Partial<OpenAIChat> = {}): OpenAIChat => ({
    role: 'user',
    content,
    ...extra,
})

describe('prompt assembler', () => {
    it('merges adjacent system prompts from one turn and keeps both card sources', () => {
        const assembler = createPromptAssembler({ mergeAdjacentSystem: true, trackSources: true })
        const main = { name: 'Main', kind: 'plain' }
        const note = { name: 'Note', kind: 'authornote' }
        assembler.push([message('rules', { role: 'system' })], main)
        assembler.push([message('note', { role: 'system' }), message(' ')], note)
        assembler.push([message('summary', { role: 'system', memo: 'hypaMemory' })], note)

        expect(assembler.messages.map(chat => chat.content)).toEqual(['rules\n\nnote', 'summary'])
        expect(assembler.sources?.get(assembler.messages[0])).toEqual([main, note])
    })

    it('copies pushed messages so cache points stay on the assembled prompt', () => {
        const assembler = createPromptAssembler({ mergeAdjacentSystem: false, trackSources: false })
        const turns = [message('a'), message('b', { role: 'assistant' }), message('c'), message('d')]
        assembler.push(turns)
        assembler.markCachePoints(2, chat => chat.role === 'user')

        expect(assembler.messages.map(chat => !!chat.cachePoint)).toEqual([false, false, true, true])
        expect(turns.some(chat => chat.cachePoint)).toBe(false)
    })
})

describe('prompt token budget', () => {
    it('drops the oldest history but never the newest message', () => {
        const chats = [message('1'), message('2'), message('3')]
        expect(trimOldestHistory(chats, [5, 5, 5], 15, 10)).toEqual({ fits: true, chats: chats.slice(1), tokens: 10 })
        expect(trimOldestHistory(chats, [5, 5, 5], 15, 4)).toMatchObject({ fits: false, tokens: 5 })
    })

    it('empties only removable messages from the start of the final prompt', async () => {
        const prompt = [message('system', { removable: false }), message('old', { removable: true }), message('new')]
        const result = await clearRemovableUntilFits(prompt, 30, 20, async () => 10)
        expect(result).toMatchObject({ fits: true, tokens: 20 })
        expect(result.prompt.map(chat => chat.content)).toEqual(['system', 'new'])
        expect(await clearRemovableUntilFits([message('a')], 30, 20, async () => 10)).toMatchObject({ fits: false })
    })
})

describe('lorebook prompt placement', () => {
    const lore = (prompt: string, extra: Partial<ActiveLorebook>) =>
        ({ prompt, role: 'system', pos: '', inject: null, depth: 0, ...extra }) as ActiveLorebook

    it('resolves nested positions, drops unknown ones and applies injections', () => {
        const prepared = prepareLorebookPrompts(
            [
                lore('outer {{position::inner}}', { pos: 'pt_outer' }),
                lore('deep', { pos: 'pt_inner' }),
                lore('added', { inject: { location: 'main', operation: 'append', param: '', lore: false } } as never),
                lore('X', { inject: { location: 'main', operation: 'replace', param: 'old', lore: false } } as never),
            ],
            {} as never,
        )
        expect(prepared.resolvePosition('{{position::outer}} {{position::missing}}')).toBe('outer deep ')
        expect(prepared.injectInto('old text', 'main')).toBe('X text added')
    })

    it('orders description lorebooks and keeps assistant prefills last', () => {
        const prepared = prepareLorebookPrompts(
            [
                lore('prefill', { pos: 'depth', role: 'assistant' }),
                lore('end', { pos: 'depth' }),
                lore('before 1', { pos: 'before_desc' }),
                lore('before 2', { pos: 'before_desc' }),
                lore('after', { pos: 'scenario' }),
                lore('deep', { pos: 'depth', depth: 2 }),
            ],
            {} as never,
        )
        expect(prepared.beforeDescription.map(chat => chat.content)).toEqual(['before 2', 'before 1'])
        expect(prepared.afterDescription.map(chat => chat.content)).toEqual(['after'])
        expect(prepared.postEverything.map(chat => chat.content)).toEqual(['end', 'prefill'])
        expect(prepared.depthPrompts.map(entry => entry.prompt)).toEqual(['deep'])
    })
})
