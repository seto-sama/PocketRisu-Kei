import { oneLine } from '../../shared/messageExcerpt.mjs'
import { stripThoughts } from '../../shared/thoughts.mjs'
import { stripMarkup } from './textReplace'

const previewLength = 160
const renderedThoughts = /<details class="x-risu-thoughts">[\s\S]*?<\/details>/g
const headingLine = /^[ \t]*#{1,6}[ \t].*$/gm
const dialogue = /"[^"\n]+"|“[^”\n]+”|「[^」\n]+」|『[^』\n]+』/

export type SwipeText = ReturnType<typeof swipeText>

// Rerolls often share their headings and opening, so the first spoken line tells them apart.
export function swipeText(source: string) {
  const plain = stripMarkup(stripThoughts(source).replace(renderedThoughts, ''))
  const text = oneLine(plain).trim() || oneLine(source)
  const body = plain.replace(headingLine, '')
  const preview = oneLine(body.slice(Math.max(0, body.search(dialogue)))).trim() || text
  return { text, preview: preview.slice(0, previewLength) }
}
