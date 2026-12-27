import { expect, it } from 'vitest'
import { mentionText, resolveMentions, type Mention } from './mentions'

const lamp = { prefix: 'toggles.1', label: 'Blue lantern', identity: 'blue', detail: 'Switch #2' }
const choices: Mention[] = [
  lamp,
  { ...lamp, prefix: 'cbs.card.0', detail: 'Regex #1' },
  { ...lamp, prefix: 'chat.var.0', label: '$gauge' },
  { ...lamp, prefix: 'persona.0', label: '별자리' },
]
const resolve = (text: string) => resolveMentions(text, choices, [])

it('resolves only whole names, preserves particles and lists ties', () => {
  expect(resolve('@BLUE lantern @별자리의 @$gauge @gauge')?.sent).toBe(
    '@[toggles.1|cbs.card.0] @[persona.0]의 @[chat.var.0] @[chat.var.0]',
  )
  for (const text of ['@별자리부터', '@별자리에는', '@lantern', '@Blue', '@gau']) expect(resolve(text)).toBeNull()
})

it('allows literal at signs while rejecting stale selections', () => {
  const literal = 'abc@[a] @[attr] me@gauge \\@Blue path\\@gauge'
  expect(resolve(literal + ' @gauge')?.sent).toBe(literal + ' @[chat.var.0]')
  expect(resolve(mentionText(lamp))).toBeNull()
  expect(resolveMentions(mentionText(lamp), choices, [{ ...lamp, identity: 'other' }])).toBeNull()
})
