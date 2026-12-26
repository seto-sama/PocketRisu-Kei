import { tokenize, TokenType } from '@csstools/css-tokenizer'

export type HiddenImageColors = { darkbg?: string; darkborderc?: string; subtext?: string }
const fallbackColors: Required<HiddenImageColors> = { darkbg: '#21222c', darkborderc: '#4b5563', subtext: '#64748b' }

// Custom schemes are free text, so only plain color values reach the SVG
const safeColorRegex = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/]+\))$/i

function pickColor(value: unknown, fallback: string) {
  return typeof value === 'string' && safeColorRegex.test(value.trim()) ? value.trim() : fallback
}

// lucide image-off
export const hiddenImageIcon =
  '<line x1="2" y1="2" x2="22" y2="22"/>' +
  '<path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/>' +
  '<line x1="13.5" y1="13.5" x2="6" y2="21"/>' +
  '<line x1="18" y1="12" x2="21" y2="15"/>' +
  '<path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59"/>' +
  '<path d="M21 15V5a2 2 0 0 0-2-2H9"/>'

function renderHiddenImageSvg(colors?: HiddenImageColors) {
  const bg = pickColor(colors?.darkbg, fallbackColors.darkbg)
  const border = pickColor(colors?.darkborderc, fallbackColors.darkborderc)
  const icon = pickColor(colors?.subtext, fallbackColors.subtext)
  // Without size or viewBox, the frame fills the image box while the centered icon stays fixed-size.
  return (
    '<svg xmlns="http://www.w3.org/2000/svg">' +
    '<style>' +
    'rect{x:1px;y:1px;width:calc(100% - 2px);height:calc(100% - 2px)}' +
    '.i{transform:translate(-20px,-20px) scale(1.6667)}' +
    '@media (max-width:120px),(max-height:90px){.i{transform:translate(-10px,-10px) scale(.8333)}}' +
    '@media (max-width:36px),(max-height:28px){.i{display:none}}' +
    '</style>' +
    `<rect width="100%" height="100%" rx="10" fill="${bg}" fill-opacity="0.7" stroke="${border}" stroke-width="2" stroke-dasharray="8 6"/>` +
    '<svg x="50%" y="50%" overflow="visible">' +
    `<g class="i" fill="none" stroke="${icon}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${hiddenImageIcon}</g>` +
    '</svg>' +
    '</svg>'
  )
}

let cachedSvg = ''
let cachedDataUri = ''

export function hiddenImageDataUri(colors?: HiddenImageColors) {
  const svg = renderHiddenImageSvg(colors)
  if (svg !== cachedSvg) {
    cachedSvg = svg
    // URI encoding keeps the SVG safe in serialized HTML attributes and style text.
    cachedDataUri = 'data:image/svg+xml,' + encodeURIComponent(svg)
  }
  return cachedDataUri
}

export const hiddenImageSrc = hiddenImageDataUri()
const hiddenImageCssUrl = `url("${hiddenImageSrc}")`

export function applyHiddenImageTheme(html: string, colors?: HiddenImageColors) {
  if (!html.includes(hiddenImageSrc)) return html
  return html.replaceAll(hiddenImageSrc, hiddenImageDataUri(colors))
}

const transparentGifPrefix = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP'
/** Transparent spacer gifs are layout helpers, not content worth hiding. */
export function isSpacerImage(src: string) {
  return src.trim().startsWith(transparentGifPrefix)
}

function isHiddenImageExempt(src: string) {
  src = src.trim()
  return src === '' || src.startsWith('#') || src === hiddenImageSrc || isSpacerImage(src)
}

// CSS tokenizes unquoted url() as one token, quoted url() as a function.
export function hideCssImageUrls(value: string) {
  if (!/url\(|image-set\(|\\/i.test(value)) return value
  const tokens = tokenize({ css: value })
  let out = ''
  let last = 0
  let fontFace = false
  let skipDeclaration = false
  for (let i = 0; i < tokens.length; i++) {
    const [type, , start, end, data] = tokens[i]
    if (type === TokenType.CloseCurly) fontFace = false
    if (type === TokenType.Semicolon || type === TokenType.CloseCurly || type === TokenType.OpenCurly) {
      skipDeclaration = false
    }
    if (fontFace || skipDeclaration) continue
    if (type === TokenType.AtKeyword) {
      fontFace = data.value.toLowerCase() === 'font-face'
      skipDeclaration = data.value.toLowerCase() === 'import'
    }
    if (type === TokenType.Ident && data.value.toLowerCase() === 'cursor') {
      let next = i + 1
      while (tokens[next][0] === TokenType.Whitespace || tokens[next][0] === TokenType.Comment) next++
      skipDeclaration = tokens[next][0] === TokenType.Colon
    }
    let after = end + 1
    if (type === TokenType.URL) {
      if (isHiddenImageExempt(data.value)) continue
    } else if (type === TokenType.Function && /^(url|(?:-webkit-)?image-set)$/i.test(data.value)) {
      let depth = 1
      while (depth && ++i < tokens.length) {
        const [kind] = tokens[i]
        if (kind === TokenType.Function || kind === TokenType.OpenParen) depth++
        if (kind === TokenType.CloseParen) depth--
      }
      after = depth ? value.length : tokens[i][3] + 1
      if (data.value.toLowerCase() === 'url') {
        const arg = value
          .slice(end + 1, depth ? after : after - 1)
          .trim()
          .replace(/^(['"])(.*)\1$/s, '$2')
        if (isHiddenImageExempt(arg)) continue
      }
    } else continue
    out += value.slice(last, start) + hiddenImageCssUrl
    last = after
  }
  return out + value.slice(last)
}
