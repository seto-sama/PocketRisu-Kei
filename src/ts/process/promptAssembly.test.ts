import { describe, expect, it, vi } from 'vitest'
import type { OpenAIChat } from './index.svelte'
import { createPromptAssembler } from './promptAssembler'
import { dropRemovableUntilFits, trimOldestHistory } from './promptBudget'
import { sumPromptPartTokens } from './promptParts'
import { relinkPromptSegments, uniquePromptSources, type PromptSource } from './promptSources'
import { prepareLorebookPrompts, type ActiveLorebook } from './promptLorebooks'

vi.mock('./lorebookPrompt', () => ({ renderLorebookContent: (text: string) => text }))

const message = (content: string, extra: Partial<OpenAIChat> = {}): OpenAIChat => ({
  role: 'user',
  content,
  ...extra,
})

const source = (name: string, part: PromptSource['part']): PromptSource => ({ name, kind: name, part })

describe('prompt assembler', () => {
  it('merges adjacent system prompts from one turn and keeps both card sources', () => {
    const assembler = createPromptAssembler({ mergeAdjacentSystem: true })
    const main = source('Main', 'prompt')
    const note = source('Note', 'authorNote')
    assembler.push([message('rules', { role: 'system' })], main)
    assembler.push([message('note', { role: 'system' }), message(' ')], note)
    assembler.push([message('summary', { role: 'system', memo: 'hypaMemory' })], note)
    expect(assembler.messages.map(chat => chat.content)).toEqual(['rules\n\nnote', 'summary'])
    expect(uniquePromptSources(assembler.segments.get(assembler.messages[0])!)).toEqual([main, note])
  })

  it('copies pushed messages so cache points stay on the assembled prompt', () => {
    const assembler = createPromptAssembler({ mergeAdjacentSystem: false })
    const turns = [message('a'), message('b', { role: 'assistant' }), message('c'), message('d')]
    assembler.push(turns, source('Chat', 'other'))
    assembler.markCachePoints(2, chat => chat.role === 'user')
    expect(assembler.messages.map(chat => !!chat.cachePoint)).toEqual([false, false, true, true])
    expect(turns.some(chat => chat.cachePoint)).toBe(false)
  })
})

describe('prompt part tokens', () => {
  const countTokens = async (chat: OpenAIChat) => chat.content.length

  async function sumParts(prompt: OpenAIChat[], assembler: ReturnType<typeof createPromptAssembler>) {
    const tokens = new Map<OpenAIChat, number>()
    for (const chat of prompt) tokens.set(chat, await countTokens(chat))
    return sumPromptPartTokens(prompt, tokens, assembler.segments, countTokens)
  }

  it('splits merged messages by part without losing tokens and keeps tags out of the prompt', async () => {
    const assembler = createPromptAssembler({ mergeAdjacentSystem: true })
    assembler.push([message('a'.repeat(10), { role: 'system' })], source('Main', 'prompt'))
    assembler.push(
      [message('b'.repeat(20), { role: 'system', part: 'lorebook' }), message('c'.repeat(3), { role: 'system' })],
      source('Description', 'description'),
    )
    assembler.push([message('hello', { part: 'chat' }), message('trigger')], source('Chat', 'other'))
    const parts = await sumParts(assembler.messages, assembler)
    expect(assembler.messages.some(chat => 'part' in chat)).toBe(false)
    expect(parts).toEqual({ prompt: 11, lorebook: 23, description: 3, chat: 5, other: 7 })
  })

  it('follows messages replaced by an edit listener and counts added ones as other', async () => {
    const assembler = createPromptAssembler({ mergeAdjacentSystem: true })
    assembler.push([message('rules', { role: 'system' })], source('Main', 'prompt'))
    const edited = [message('rules', { role: 'system' }), message('added')]
    relinkPromptSegments([...assembler.messages], edited, assembler.segments)
    expect(await sumParts(edited, assembler)).toEqual({ prompt: 5, other: 5 })
  })
})

describe('prompt token budget', () => {
  it('drops the oldest history but never the newest message', () => {
    const chats = [message('1'), message('2'), message('3')]
    expect(trimOldestHistory(chats, [5, 5, 5], 15, 10)).toEqual({ fits: true, chats: chats.slice(1), tokens: 10 })
    expect(trimOldestHistory(chats, [5, 5, 5], 15, 4)).toMatchObject({ fits: false, tokens: 5 })
  })

  it('drops only removable messages from the start of the final prompt, attachments included', () => {
    const prompt = [
      message('system', { removable: false }),
      message('old', { removable: true, multimodals: [{ type: 'image', base64: '' }] }),
      message('new', { removable: true }),
    ]
    const tokens = new Map(prompt.map(chat => [chat, 10]))
    expect(dropRemovableUntilFits(prompt, 30, 20, tokens)).toEqual({
      fits: true,
      tokens: 20,
      prompt: [prompt[0], prompt[2]],
    })
    expect(dropRemovableUntilFits(prompt, 30, 5, tokens)).toMatchObject({ fits: false, tokens: 10 })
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
