import type { MessageExcerpt } from 'src/ts/storage/nodeStorage'

const letter = /[\p{L}\p{N}]/u
const lettersOf = (text: string) => [...text.toLowerCase()].filter(char => letter.test(char))

function commonLength(a: string[], aStart: number, b: string[], bStart: number, step: 1 | -1) {
  let length = 0
  while (a[aStart + length * step] !== undefined && a[aStart + length * step] === b[bStart + length * step]) length++
  return length
}

export function findExcerpt(root: Element, { before, match, after }: MessageExcerpt): Range | null {
  const wanted = lettersOf(match)
  if (!wanted.length) return null
  const letters: string[] = []
  const places: { node: Text; offset: number; length: number }[] = []
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    let offset = 0
    for (const char of node.data) {
      for (const lower of char.toLowerCase()) {
        if (!letter.test(lower)) continue
        letters.push(lower)
        places.push({ node, offset, length: char.length })
      }
      offset += char.length
    }
  }
  const lead = lettersOf(before)
  const tail = lettersOf(after)
  let best = { index: -1, score: -1 }
  for (let index = letters.indexOf(wanted[0]); index >= 0; index = letters.indexOf(wanted[0], index + 1)) {
    if (commonLength(wanted, 0, letters, index, 1) < wanted.length) continue
    const score =
      commonLength(lead, lead.length - 1, letters, index - 1, -1) +
      commonLength(tail, 0, letters, index + wanted.length, 1)
    if (score > best.score) best = { index, score }
  }
  if (best.index < 0) return null
  const first = places[best.index]
  const last = places[best.index + wanted.length - 1]
  const range = root.ownerDocument.createRange()
  range.setStart(first.node, first.offset)
  range.setEnd(last.node, last.offset + last.length)
  return range
}

export function trackExcerpt(message: HTMLElement, excerpt: MessageExcerpt) {
  let match: Range | null = null
  let overlay: HTMLElement
  return () => {
    const body = message.querySelector('.chattext')
    if (!match || match.collapsed || !body?.contains(match.startContainer)) {
      match = body && findExcerpt(body, excerpt)
    }
    const rect = match?.getBoundingClientRect()
    if (!rect?.width && !rect?.height) {
      if (overlay?.childElementCount) overlay.replaceChildren()
      return null
    }
    overlay ??= createHighlight(message)
    if (overlay.isConnected) placeHighlight(overlay, match)
    return rect
  }
}

function createHighlight(message: HTMLElement) {
  message.querySelector(':scope > .risu-search-highlight')?.remove()
  const overlay = document.createElement('div')
  overlay.className = 'risu-search-highlight'
  overlay.onanimationend = () => overlay.remove()
  message.append(overlay)
  return overlay
}

function placeHighlight(overlay: HTMLElement, match: Range) {
  const lines: { top: number; right: number; bottom: number; left: number }[] = []
  for (const { top, right, bottom, left, width } of match.getClientRects()) {
    if (!width) continue
    const middle = (top + bottom) / 2
    const line = lines.find(line => middle >= line.top && middle <= line.bottom)
    if (!line) lines.push({ top, right, bottom, left })
    else {
      line.top = Math.min(line.top, top)
      line.right = Math.max(line.right, right)
      line.bottom = Math.max(line.bottom, bottom)
      line.left = Math.min(line.left, left)
    }
  }

  // Reuse marks to avoid a MutationObserver loop.
  while (overlay.childElementCount > lines.length) overlay.lastElementChild!.remove()
  const origin = overlay.getBoundingClientRect()
  lines.forEach(({ top, right, bottom, left }, index) => {
    const mark = (overlay.children[index] as HTMLElement) ?? overlay.appendChild(document.createElement('span'))
    mark.style.left = `${left - origin.left}px`
    mark.style.top = `${top - origin.top}px`
    mark.style.width = `${right - left}px`
    mark.style.height = `${bottom - top}px`
  })
}
