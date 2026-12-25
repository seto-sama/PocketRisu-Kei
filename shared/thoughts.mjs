/** Collect complete outer blocks for prompts. Leave unfinished text intact.
 * @param {string} text
 * @param {string[]} [thoughts]
 */
export function stripThoughts(text, thoughts) {
  let depth = 0,
    start = 0,
    cursor = 0,
    body = ''
  for (const { index, 0: tag } of text.matchAll(/<\/?Thoughts>/g)) {
    if (tag === '<Thoughts>') {
      if (depth++ === 0) start = index
    } else if (depth && --depth === 0) {
      body += text.slice(cursor, start)
      cursor = index + tag.length
      if (thoughts) {
        thoughts.push(text.slice(start + '<Thoughts>'.length, index))
        while (text[cursor] === '\n' || text[cursor] === '\r') cursor++
      }
    }
  }
  return body + text.slice(cursor)
}
