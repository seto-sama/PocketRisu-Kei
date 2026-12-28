const BEFORE_LENGTH = 24
const AFTER_LENGTH = 120

// Line breaks would push the match out of the visible lines.
/** @param {string} text */
export const oneLine = text => text.replace(/\s+/g, ' ')

/** Text around the first match, or null.
 * @param {string} text
 * @param {RegExp} pattern
 */
export function messageExcerpt(text, pattern) {
  const match = pattern.exec(text)
  if (!match) return null
  const { index } = match
  const start = Math.max(0, index - BEFORE_LENGTH)
  const end = index + match[0].length
  return {
    before: (start > 0 ? '…' : '') + oneLine(text.slice(start, index)),
    match: oneLine(match[0]),
    after: oneLine(text.slice(end, end + AFTER_LENGTH)),
  }
}
