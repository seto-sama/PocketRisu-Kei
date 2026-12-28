import { stripThoughts } from '../../../shared/thoughts.mjs'
import type { OpenAIChat } from '../process/index.svelte.ts'

export function parseChatMLCore(data: string, render: (text: string) => string): OpenAIChat[] | null {
  const starter = '<|im_start|>'
  const ender = '<|im_end|>'
  const trimedData = data.trim()
  if (!trimedData.startsWith(starter)) return null
  return trimedData
    .split(starter)
    .filter(f => f !== '')
    .map(v => {
      const header = /^(user|system|assistant)(?:<\|im_sep\|>| |\n)/.exec(v)
      const role = (header?.[1] ?? 'user') as OpenAIChat['role']
      if (header) v = v.slice(header[0].length)
      v = v.trim()
      v = v.replaceAll(ender, '')
      const thoughts: string[] = []
      v = stripThoughts(v, thoughts)
      return {
        role: role,
        content: render(v),
        thoughts: thoughts,
      }
    })
}
