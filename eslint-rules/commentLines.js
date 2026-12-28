// Comments state only a non-obvious reason; a longer explanation belongs in the commit message.
const MAX_LINES = 2
// Tool directives, licenses and JSDoc type annotations are not prose.
const EXEMPT =
  /^\s*(eslint|oxlint|@ts-|@vitest-environment|prettier-ignore|global |#!)|copyright|@license|spdx-license/i
const TYPE_TAG = /@(param|returns?|typedef|template|type|property|callback|satisfies)\b/

/** @type {import('eslint').Rule.RuleModule} */
const commentLines = {
  meta: {
    type: 'suggestion',
    messages: { tooLong: `Comment has {{lines}} lines; keep it to ${MAX_LINES} and state only the reason.` },
    schema: [],
  },
  create(context) {
    const { sourceCode } = context
    // A comment after code on the same line documents that line alone.
    const standsAlone = comment => {
      const before = sourceCode.getTokenBefore(comment, { includeComments: true })
      return !before || before.loc.end.line < comment.loc.start.line
    }
    const contentLines = comment =>
      comment.type === 'Line'
        ? Number(!!comment.value.trim())
        : comment.value.split('\n').filter(line => line.replace(/^\s*\*?/, '').trim()).length
    return {
      Program() {
        const groups = []
        for (const comment of sourceCode.getAllComments()) {
          const isJSDoc = comment.type === 'Block' && comment.value.startsWith('*')
          if (!standsAlone(comment) || EXEMPT.test(comment.value) || (isJSDoc && TYPE_TAG.test(comment.value))) continue
          const previous = groups.at(-1)?.at(-1)
          const joins = previous && comment.loc.start.line === previous.loc.end.line + 1
          if (joins) groups.at(-1).push(comment)
          else groups.push([comment])
        }
        for (const group of groups) {
          const lines = group.reduce((sum, comment) => sum + contentLines(comment), 0)
          if (lines > MAX_LINES) {
            context.report({
              loc: { start: group[0].loc.start, end: group.at(-1).loc.end },
              messageId: 'tooLong',
              data: { lines },
            })
          }
        }
      },
    }
  },
}

export default { meta: { name: 'kei' }, rules: { 'comment-lines': commentLines } }
