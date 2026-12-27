import { tokenize, TokenType, type CSSToken } from '@csstools/css-tokenizer'
import { htmlTagPattern } from '../../../shared/html.mjs'
import { mapCbs, maskCbs, maskProse, wordSet, type MaskSession } from './structureMask'

// Keep only known syntax. Unknown tags, attributes and identifiers can all be author text.
const tags = wordSet(`
  a article aside audio b blockquote br button canvas caption char code col colgroup dd details div dl dt em
  fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input label legend li
  main mark meter nav ol option p picture pre progress s section select small source span strong style sub
  summary sup table tbody td textarea tfoot th thead tr u ul user bot video svg g path circle rect line text
`)
const attributes = wordSet(`
  alt aria-label aria-hidden checked class colspan controls disabled for height hidden href id max maxlength
  min multiple name open placeholder rel required role rowspan selected src step style tabindex target title
  type value width viewbox fill stroke d x y risu-btn risu-trigger risu-form risu-id risu-mark
  risu-change-var-name risu-change-var-value risu-change-var-mode risu-onboarding-action
`)
const cssWords = wordSet(`
  display position width height top right bottom left inset z-index float clear overflow overflow-x overflow-y
  margin padding border border-radius border-color border-style border-width box-shadow box-sizing background
  background-color background-image background-position background-repeat background-size color opacity
  visibility font font-family font-size font-weight font-style line-height text-align text-shadow
  text-decoration white-space word-break letter-spacing content cursor pointer user-select text-overflow
  ellipsis pointer-events object-fit transform transition animation filter flex flex-direction flex-grow
  flex-shrink flex-wrap flex-basis grid grid-template-columns grid-template-rows gap align-items align-self
  align-content justify-content justify-items justify-self place-items order auto none initial inherit unset
  normal important transparent currentcolor black white red green blue absolute relative fixed sticky static
  block inline inline-block inline-flex inline-grid hidden visible scroll wrap nowrap row column center start
  end stretch flex-start flex-end space-around space-between space-evenly solid dashed dotted bold italic
  sans-serif serif monospace cover contain no-repeat border-box content-box root hover active checked focus
  disabled before after first-child last-child nth-child not is has where rgb rgba hsl hsla calc var min max
  clamp repeat minmax translate translatex translatey rotate scale url linear infinite linear-gradient
  radial-gradient media supports keyframes font-face screen and or from to
`)

// A CBS expression can supply the number, leaving just a unit in the surrounding CSS.
const measure = /^(?:[-+]?(?:\d{1,6}(?:\.\d{0,6})?|\.\d{1,6}))?(?:%|px|r?em|[dsl]?v[hw]|fr|ch|pt|deg|m?s)?$/i
const sideProperty = /^(min|max)-(width|height)$|^(padding|margin|border)-(left|top|bottom|right)$/

export function maskCss(session: MaskSession, css: string): string {
  // Keep offsets intact so quotes and parentheses inside CBS cannot close the surrounding CSS token.
  const syntax = mapCbs(
    css,
    part => part,
    tag => 'x'.repeat(tag.length),
  )
  const tag = (raw: string) => maskCbs(session, raw)
  const literal = (value: string) => mapCbs(value, part => session.name(part), tag)
  const fragment = (part: string) => (measure.test(part) ? part : maskCss(session, part))

  function show([type, token, start]: CSSToken): string {
    const raw = css.slice(start, start + token.length)
    // Literal content stays hidden even if it contains CSS keywords next to a CBS tag.
    if (type === TokenType.Comment || type === TokenType.BadURL || type === TokenType.BadString) return literal(raw)
    if (type === TokenType.String) {
      return raw.length > 1 && raw.at(-1) === raw[0] ? raw[0] + literal(raw.slice(1, -1)) + raw[0] : literal(raw)
    }
    if (type === TokenType.URL) {
      return raw.endsWith(')') ? raw.slice(0, 4) + literal(raw.slice(4, -1)) + ')' : literal(raw)
    }
    if (raw !== token) return mapCbs(raw, fragment, tag)

    switch (type) {
      case TokenType.Ident:
      case TokenType.Function:
      case TokenType.AtKeyword: {
        if (css[start - 1] === '.') return session.reference(raw)
        const word = raw.replace(/^@|\($/g, '').toLowerCase()
        if (cssWords.has(word) || tags.has(word) || sideProperty.test(word)) return raw
        return type === TokenType.Function ? session.name(raw.slice(0, -1)) + '(' : session.name(raw)
      }
      case TokenType.Hash:
        return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(raw) && !/^[^{};]*\{/.test(css.slice(start))
          ? raw
          : '#' + session.reference(raw.slice(1))
      case TokenType.Dimension:
      case TokenType.Number:
      case TokenType.Percentage:
        return measure.test(raw) ? raw : session.name(raw)
      default:
        return raw
    }
  }
  return tokenize({ css: syntax }).map(show).join('')
}

function maskAttributes(session: MaskSession, text: string) {
  const attr = /(\s+)([^\s=/>]+)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+))?/y
  let out = ''
  let end = 0
  for (let match = attr.exec(text); match; match = attr.exec(text)) {
    const [, space, name, eq, value] = match
    const key = name.toLowerCase()
    out += space + (attributes.has(key) ? name : session.name(name))
    end = attr.lastIndex
    if (!value) continue
    const quote = /^["']/.test(value) ? value[0] : ''
    const body = quote ? value.slice(1, -1) : value
    let shown: string
    if (key === 'style') shown = maskCss(session, body)
    else if (key === 'class') {
      shown = mapCbs(
        body,
        part => part.replace(/\S+/g, word => replacementPart(session, word)),
        tag => maskReplacement(session, tag),
      )
    } else if (key === 'type' && /^(checkbox|radio|text|button|number|range|submit)$/i.test(body)) shown = body
    else shown = maskReplacement(session, body)
    out += eq + quote + shown + quote
  }
  const rest = text.slice(end)
  return out + (/^\s*\/?\s*$/.test(rest) ? rest : session.name(rest))
}

// Replacement references can occur both in text nodes and inside HTML attributes.
function maskReplacement(session: MaskSession, text: string) {
  return maskCbs(session, text, replacementPart)
}

function replacementPart(session: MaskSession, text: string) {
  return text
    .split(/(\$(?:[$&'\x60n]|\d{1,2}|<[^>]+>)|@@(?:move_top|move_bottom|inject|repeat_back|emo)\b)/g)
    .map((part, i) => {
      if (i % 2 === 0) return maskProse(session, part)
      return part.startsWith('$<') ? '$<' + session.name(part.slice(2, -1)) + '>' : part
    })
    .join('')
}

const markup = new RegExp('<!--([\\s\\S]*?)-->|(?<!\\$)' + htmlTagPattern.source, 'g')

export function maskHtml(session: MaskSession, html: string) {
  let out = ''
  let end = 0
  let style = false
  for (const match of html.matchAll(markup)) {
    const [raw, comment, close, tag, attrs] = match
    const { index } = match
    const name = tag?.toLowerCase()
    if (style && !(close && name === 'style')) continue
    out += (style ? maskCss : maskReplacement)(session, html.slice(end, index))
    if (comment !== undefined) out += '<!--' + session.name(comment) + '-->'
    else if (!tags.has(name)) out += session.name(raw)
    else out += '<' + close + tag + maskAttributes(session, attrs) + '>'
    style = !close && name === 'style'
    end = index + raw.length
  }
  return out + maskReplacement(session, html.slice(end))
}

// Escapes and ranges are syntax. Literal runs and capture names share IDs with the replacement.
const patternToken =
  /\\[pP]\{(?:Script=Hangul|L|N|Letter|Number)\}|가-힣|\\(?:[dDsSwWbBfnrtvk]|[1-9]\d?|[\p{P}\p{S}])|a-z|A-Z|0-9|([\p{L}\p{M}\p{N}_]+|\P{ASCII})/gu

export function maskPattern(session: MaskSession, pattern: string) {
  return mapCbs(
    pattern,
    part => part.replace(patternToken, (token, literal) => (literal ? session.value(literal) : token)),
    tag => maskCbs(session, tag),
  )
}

const action = /^(?:order -?\d{1,6}|cbs|move_top|move_bottom|inject|repeat_back|no_end_nl)$/

export function maskFlags(session: MaskSession, flags: string) {
  const rest = flags.replace(/<([^<>]*)>/g, (group, body: string) =>
    body.split(',').every(item => action.test(item.trim())) ? '' : group,
  )
  return /^[dgimsuvy]*$/.test(rest) ? flags : session.name(flags)
}
