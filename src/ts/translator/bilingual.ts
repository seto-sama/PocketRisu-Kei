import { shouldRenderAsBlockquote } from '../parser/markdownRender'

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'caption',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
])
export const BLOCK_SELECTOR = [...BLOCK_TAGS].join(',')
// Any other element came from HTML the model wrote.
const MARKDOWN_TAGS = new Set([
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ol',
  'p',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
  'a',
  'code',
  'del',
  'em',
  'mark',
  's',
  'strong',
])
// <risu-style> holds a hex-encoded <style>.
const HIDDEN_TAGS = new Set(['script', 'style', 'template', 'risu-style'])
const HIDDEN_SELECTOR = [...HIDDEN_TAGS].join(',')
const OPAQUE_TAGS = new Set([...HIDDEN_TAGS, 'pre'])
// A copied control would act twice.
const NOT_COPIED_SELECTOR = 'button,input,select,textarea,[translate="no"]'
const SOURCE_CLASS = 'x-risu-bilingual-source'
const SOURCE_LINE_CLASS = 'x-risu-bilingual-line'
const SOURCE_GLOSS_CLASS = 'x-risu-bilingual-gloss'
const SOURCE_STACK_CLASS = 'x-risu-bilingual-stack'
export const BILINGUAL_SOURCE_SELECTOR = `.${SOURCE_CLASS}`
export const BILINGUAL_LINE_SELECTOR = `.${SOURCE_LINE_CLASS}`
export const BILINGUAL_STACK_SELECTOR = `.${SOURCE_STACK_CLASS}`
// Shared by a pair's holders; the first also holds both pre-gloss texts.
const PAIR_ATTRIBUTE = 'data-risu-bilingual-pair'
const PAIR_SOURCE_ATTRIBUTE = 'data-risu-bilingual-source'
const PAIR_TRANSLATION_ATTRIBUTE = 'data-risu-bilingual-translation'
let pairCount = 0
type Script = 'Latin' | 'Hangul' | 'Han' | 'Kana' | 'Cyrillic' | 'Arabic' | 'Other'
const TARGET_SCRIPTS: Record<string, Script[]> = {
  ko: ['Hangul'],
  ja: ['Kana', 'Han'],
  zh: ['Han'],
  'zh-TW': ['Han'],
  ru: ['Cyrillic'],
  uk: ['Cyrillic'],
  fa: ['Arabic'],
}
type Role = 'heading' | 'prose' | 'container'
interface Unit {
  node: Node
  tag: string
  role: Role
  text: string
  numbers: Set<string>
  words: Set<string>
  // Words left in a non-target script, which point at their source.
  kept: string[]
  segment?: { block: Element; lineBreak: Element | null; last: boolean }
}
interface Context {
  targetScripts: Script[] | null
  scriptShares: Map<string, number>
}
type Step =
  | { kind: 'pair'; source: Unit[]; translated: Unit[] }
  | { kind: 'source'; source: Unit }
  | { kind: 'translated'; translated: Unit }

export function composeBilingualHtml(sourceHtml: string, translatedHtml: string, targetLanguage: string): string {
  // A parsed document would hoist a leading <style> into <head>.
  const source = document.createElement('template')
  source.innerHTML = sourceHtml
  const translated = document.createElement('template')
  translated.innerHTML = translatedHtml
  const context: Context = {
    targetScripts: TARGET_SCRIPTS[targetLanguage] ?? null,
    scriptShares: new Map(),
  }
  pairChildren(source.content, translated.content, false, context)
  return translated.innerHTML
}

function pairChildren(sourceParent: Node, translatedParent: Node, inHtml: boolean, context: Context) {
  const translated = unitsOf(translatedParent, inHtml, context)
  const steps = align(unitsOf(sourceParent, inHtml, context), translated)
  markEditingPairs(steps)
  let anchor: Node | null = null
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]
    if (step.kind === 'translated') {
      anchor = step.translated.node
    } else if (step.kind === 'pair') {
      anchor = pairUnits(step.source, step.translated, inHtml, context)
    } else {
      if (anchor && anchor.parentNode !== translatedParent) {
        anchor = anchor.parentNode!.insertBefore(sourceLine([childrenOf(step.source)]), anchor)
      } else {
        const copy = textCopy(step.source.node)
        if (copy) anchor = translatedParent.insertBefore(markAsSource(copy), anchor)
      }
    }
    const next = step.kind === 'pair' ? step.translated[0] : step.kind === 'translated' ? step.translated : null
    if (next?.segment && !next.segment.lineBreak) anchor = next.segment.block
  }
  for (const { node, segment } of translated) {
    if (!segment || !(node instanceof Element)) continue
    if (node.firstChild instanceof Element && node.firstChild.classList.contains(SOURCE_LINE_CLASS)) {
      segment.lineBreak?.remove()
    }
    node.replaceWith(...node.childNodes)
  }
}

function align(source: Unit[], translated: Unit[]): Step[] {
  const steps: Step[] = []
  let i = 0
  let j = 0
  const pins = findPins(source, translated)
  for (const pin of pins) {
    steps.push(...alignGap(source.slice(i, pin.source), translated.slice(j, pin.start)))
    steps.push(pair([source[pin.source]], translated.slice(pin.start, pin.end)))
    i = pin.source + 1
    j = pin.end
  }
  steps.push(...alignGap(source.slice(i), translated.slice(j)))
  return steps
}
interface Pin {
  source: number
  start: number
  end: number
}

function findPins(source: Unit[], translated: Unit[]): Pin[] {
  const pins: Pin[] = []
  translated.forEach((unit, j) => {
    const matches = source.flatMap((candidate, i) => (isEvidence(candidate, unit) ? [i] : []))
    if (matches.length !== 1) return
    const last = pins.at(-1)
    // Neighbours pinned to one source are a split, which containers cannot be.
    if (last && last.source === matches[0] && last.end === j && unit.role !== 'container') last.end = j + 1
    else pins.push({ source: matches[0], start: j, end: j + 1 })
  })
  // Keep the longest chain of pins that do not cross.
  const length = pins.map(() => 1)
  const previous = pins.map(() => -1)
  pins.forEach((pin, k) => {
    for (let p = 0; p < k; p++) {
      if (pins[p].source < pin.source && length[p] + 1 > length[k]) {
        length[k] = length[p] + 1
        previous[k] = p
      }
    }
  })
  const chain: Pin[] = []
  for (let k = length.indexOf(Math.max(0, ...length)); k >= 0; k = previous[k]) chain.unshift(pins[k])
  return chain
}

function isEvidence(source: Unit, translated: Unit): boolean {
  if (!compatible(source, translated)) return false
  if (source.text === translated.text) return true
  if (translated.kept.length && translated.kept.every(word => source.words.has(word))) return true
  return (
    translated.numbers.size > 0 &&
    translated.numbers.size === source.numbers.size &&
    [...translated.numbers].every(number => source.numbers.has(number))
  )
}

function alignGap(source: Unit[], translated: Unit[]): Step[] {
  if (!source.length || !translated.length || zippable(source, translated)) return alignRun(source, translated)
  // An added or omitted heading must not shift the pairs around it.
  for (const side of ['source', 'translated'] as const) {
    const units = side === 'source' ? source : translated
    const other = side === 'source' ? translated : source
    const remaining = units.filter(unit => other.some(candidate => compatible(unit, candidate)))
    if (remaining.length === units.length) continue
    const matched = new Set(remaining)
    const steps = side === 'source' ? alignGap(remaining, translated) : alignGap(source, remaining)
    const merged: Step[] = []
    let next = 0
    const flush = (last?: Unit) => {
      while (next < units.length) {
        const unit = units[next++]
        if (!matched.has(unit)) {
          merged.push(side === 'source' ? { kind: 'source', source: unit } : { kind: 'translated', translated: unit })
        }
        if (unit === last) break
      }
    }
    for (const step of steps) {
      if (step.kind === 'pair') flush(step[side].at(-1))
      else if (step.kind === side) flush(step.kind === 'source' ? step.source : step.translated)
      merged.push(step)
    }
    flush()
    return merged
  }
  const sourceSections = sections(source)
  const translatedSections = sections(translated)
  if (sourceSections.length === translatedSections.length) {
    return sourceSections.flatMap((section, index) => [
      ...alignRun(section.headings, translatedSections[index].headings),
      ...alignRun(section.body, translatedSections[index].body),
    ])
  }
  return alignRun(source, translated)
}

function sections(units: Unit[]): { headings: Unit[]; body: Unit[] }[] {
  const result: { headings: Unit[]; body: Unit[] }[] = []
  for (const unit of units) {
    const last = result.at(-1)
    if (unit.role === 'heading') {
      if (last && !last.body.length) last.headings.push(unit)
      else result.push({ headings: [unit], body: [] })
    } else if (last) last.body.push(unit)
    else result.push({ headings: [], body: [unit] })
  }
  return result
}

function alignRun(source: Unit[], translated: Unit[]): Step[] {
  if (zippable(source, translated)) return source.map((unit, index) => pair([unit], [translated[index]]))
  const units = [...source, ...translated]
  const sameText =
    source.length && translated.length && units.every(unit => unit.role !== 'container' && unit.role === units[0].role)
  if (!sameText) {
    return [
      ...source.map(unit => ({ kind: 'source', source: unit }) as const),
      ...translated.map(unit => ({ kind: 'translated', translated: unit }) as const),
    ]
  }
  return [pair(source, translated)]
}

function zippable(source: Unit[], translated: Unit[]) {
  return source.length === translated.length && source.every((unit, index) => compatible(unit, translated[index]))
}

function compatible(source: Unit, translated: Unit) {
  return source.role === translated.role && (source.role !== 'container' || source.tag === translated.tag)
}

function pair(source: Unit[], translated: Unit[]): Step {
  return { kind: 'pair', source, translated }
}

function pairUnits(source: Unit[], translated: Unit[], inHtml: boolean, context: Context): Node {
  const [first] = source
  const html = inHtml || fromModelHtml(translated[0].tag)
  if (first.role === 'container') {
    pairChildren(first.node, translated[0].node, html, context)
    return translated[0].node
  }
  const holders = translated.map(holderOf)
  const [target] = holders
  const sourceText = joinText(source)
  for (const holder of holders) formatGlossesIn(holder, sourceText.toLowerCase())

  // These need no source line, but the pair stays marked for editing.
  if (
    sourceText === joinText(translated) ||
    isUntranslated(source, translated, context) ||
    containsBody(
      holders,
      source.map(unit => unit.node),
    ) ||
    (html && !isSentenceLike(sourceText))
  ) {
    return target
  }

  // A block line would become a flex item, or leave a list marker alone on its own line.
  if (html || !BLOCK_TAGS.has(target.localName)) {
    stackOverText(target, sourceLine(source.map(childrenOf)))
    return target
  }
  if (
    source.length === 1 &&
    holders.length === 1 &&
    first.node instanceof Element &&
    pairDialogue(first.node, target)
  ) {
    return target
  }
  target.insertBefore(sourceLine(source.map(childrenOf)), target.firstChild)
  return target
}

function stackOverText(holder: Element, line: HTMLElement) {
  const children = [...holder.childNodes]
  const hasText = (node: Node) => !!textCopy(node)?.textContent?.trim()
  const first = children.findIndex(hasText)
  const last = children.findLastIndex(hasText)
  if (first < 0) {
    holder.insertBefore(line, holder.firstChild)
    return
  }
  const stack = document.createElement('span')
  stack.className = SOURCE_STACK_CLASS
  holder.insertBefore(stack, children[first])
  // Unwrapped, inline formatting would become rows of the stack.
  const text = document.createElement('span')
  text.append(...children.slice(first, last + 1))
  stack.append(line, text)
}

// Gloss formatting replaces text nodes, so bare text gets a holder that stays.
function holderOf(unit: Unit): Element {
  if (unit.node instanceof Element) return unit.node
  const holder = document.createElement('span')
  ;(unit.node as ChildNode).replaceWith(holder)
  holder.append(unit.node)
  unit.node = holder
  return holder
}

// Editing works on whole paragraphs, so a pair ends where both sides end one.
function markEditingPairs(steps: Step[]) {
  const source = new Set<Node>()
  const translated = new Set<Element>()
  let sourceOpen = false
  let translatedOpen = false
  for (const step of steps) {
    if (step.kind === 'pair' && step.source[0].role === 'container') continue
    if (step.kind !== 'pair' && !sourceOpen && !translatedOpen) continue
    if (step.kind !== 'translated') {
      for (const unit of step.kind === 'pair' ? step.source : [step.source]) {
        source.add(unit.segment?.block ?? unit.node)
        sourceOpen = unit.segment?.last === false
      }
    }
    if (step.kind !== 'source') {
      for (const unit of step.kind === 'pair' ? step.translated : [step.translated]) {
        translated.add(unit.segment?.block ?? holderOf(unit))
        translatedOpen = unit.segment?.last === false
      }
    }
    if (sourceOpen || translatedOpen) continue
    if (source.size && translated.size) {
      const id = String(++pairCount)
      const [first] = translated
      for (const holder of translated) holder.setAttribute(PAIR_ATTRIBUTE, id)
      first.setAttribute(PAIR_SOURCE_ATTRIBUTE, [...source].map(plainText).join('\n\n'))
      first.setAttribute(PAIR_TRANSLATION_ATTRIBUTE, [...translated].map(plainText).join('\n\n'))
    }
    source.clear()
    translated.clear()
  }
}

// Languages end sentences in different places, so runs are matched by order.
function pairDialogue(source: Element, translated: Element): boolean {
  const sourceRuns = dialogueRuns(source)
  const translatedRuns = dialogueRuns(translated)
  const sourceDialogue = sourceRuns.filter(run => run.dialogue)
  const translatedDialogue = translatedRuns.filter(run => run.dialogue)
  if (!sourceDialogue.length || sourceDialogue.length !== translatedDialogue.length) return false
  translatedDialogue.forEach((run, index) =>
    glossDialogue(run.nodes[0] as Element, sourceDialogue[index].nodes[0] as Element),
  )
  const sourceNarration = sourceRuns.filter(run => !run.dialogue)
  const translatedNarration = translatedRuns.filter(run => !run.dialogue)
  if (sourceNarration.length === translatedNarration.length) {
    sourceNarration.forEach((run, index) => {
      translated.insertBefore(sourceLine([run.nodes]), translatedNarration[index].nodes[0])
    })
  } else if (sourceNarration.length) {
    const line = sourceLine([sourceNarration.flatMap(run => run.nodes)])
    translated.insertBefore(line, translatedNarration[0]?.nodes[0] ?? translated.firstChild)
  }
  return true
}

function dialogueRuns(element: Element): { dialogue: boolean; nodes: Node[] }[] {
  const runs: { dialogue: boolean; nodes: Node[] }[] = []
  for (const node of element.childNodes) {
    const dialogue = isDialogue(node)
    const last = runs.at(-1)
    if (!dialogue && last && !last.dialogue) last.nodes.push(node)
    else runs.push({ dialogue, nodes: [node] })
  }
  return runs.filter(run => run.dialogue || run.nodes.some(node => node.textContent?.trim()))
}

export function isDialogue(node: Node) {
  while (
    node instanceof Element &&
    (node.localName === 'em' || node.localName === 'strong') &&
    node.childNodes.length === 1
  ) {
    node = node.firstChild!
  }
  return (
    node instanceof Element &&
    node.localName === 'mark' &&
    node.hasAttribute('risu-mark') &&
    shouldRenderAsBlockquote(node.textContent ?? '')
  )
}

const QUOTE_OPENING = /^[\s\p{Ps}\p{Pi}"']+/u
// Without `)`, which closes a gloss.
const QUOTE_CLOSING = /[\s\p{Pf}\p{Po}"'」』》»〉\]—–~-]+$/u

function bodyOf(text: string) {
  return text.replace(QUOTE_OPENING, '').replace(QUOTE_CLOSING, '')
}

function containsBody(translated: Node[], source: Node[]) {
  const body = bodyOf(source.map(node => node.textContent).join('')).toLowerCase()
  return (
    body !== '' &&
    translated
      .map(node => node.textContent)
      .join('')
      .toLowerCase()
      .includes(body)
  )
}

// `“아,”` with source `“Ah,”` becomes `“아 (Ah),”`.
function glossDialogue(translated: Element, source: Element) {
  const body = bodyOf(source.textContent ?? '')
  const text = translated.textContent ?? ''
  if (!body || !bodyOf(text) || containsBody([translated], [source])) return
  let offset = text.length - (text.match(QUOTE_CLOSING)?.[0].length ?? 0)
  const walker = document.createTreeWalker(translated, NodeFilter.SHOW_TEXT)
  // An offset at a node's end would land inside an existing gloss.
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (offset < node.data.length) {
      node.parentNode!.insertBefore(glossSpan(` (${body})`), node.splitText(offset))
      return
    }
    offset -= node.data.length
  }
  translated.append(glossSpan(` (${body})`))
}

function childrenOf(unit: Unit): Node[] {
  return unit.node instanceof Element ? [...unit.node.childNodes] : [unit.node]
}

function lineSegments(element: Element): { nodes: Node[]; lineBreak: Element | null }[] {
  const segments: { nodes: Node[]; lineBreak: Element | null }[] = [{ nodes: [], lineBreak: null }]
  for (const node of element.childNodes) {
    if (node instanceof Element && node.localName === 'br') segments.push({ nodes: [], lineBreak: node })
    else segments.at(-1)!.nodes.push(node)
  }
  return segments.filter(segment => segment.nodes.some(node => alignmentText(node)))
}

function unitsOf(parent: Node, inHtml: boolean, context: Context): Unit[] {
  const units: Unit[] = []
  for (const node of parent.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE && node.nodeType !== Node.ELEMENT_NODE) continue
    if (node instanceof Element && (OPAQUE_TAGS.has(node.localName) || isProtected(node))) continue
    const text = alignmentText(node)
    if (!text) continue
    const tag = node instanceof Element ? node.localName : '#text'
    const html = inHtml || fromModelHtml(tag)
    const container = node instanceof Element && isContainer(node, html)
    const role: Role = container ? 'container' : /^h\d$/.test(tag) ? 'heading' : 'prose'
    function add(part: Node, content: string, segment?: Unit['segment']) {
      const words = wordsOf(content)
      units.push({
        node: part,
        tag,
        role,
        text: content,
        segment,
        numbers: new Set(content.match(/\d+(?:[.,]\d+)*/g)),
        words: new Set(words),
        kept: context.targetScripts ? words.filter(word => word.length > 1 && scriptShare(word, context) <= 0.5) : [],
      })
    }
    if (
      node instanceof Element &&
      role === 'prose' &&
      !html &&
      BLOCK_TAGS.has(tag) &&
      node.querySelector(':scope > br')
    ) {
      const segments = lineSegments(node)
      if (segments.length > 1) {
        segments.forEach(({ nodes, lineBreak }, index) => {
          const line = document.createElement('p')
          node.insertBefore(line, nodes[0])
          line.append(...nodes)
          add(line, alignmentText(line), { block: node, lineBreak, last: index === segments.length - 1 })
        })
        continue
      }
    }
    add(node, text)
  }
  return units
}

function fromModelHtml(tag: string) {
  return tag !== '#text' && !MARKDOWN_TAGS.has(tag)
}

function isContainer(element: Element, inHtml: boolean) {
  const children = [...element.children]
  if (children.some(child => BLOCK_TAGS.has(child.localName))) return true
  return (
    inHtml &&
    children.filter(child => child.localName !== 'br').length >= 2 &&
    [...element.childNodes].every(child => child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim())
  )
}

function isProtected(node: Node) {
  return node instanceof Element && node.getAttribute('translate') === 'no'
}

function alignmentText(node: Node): string {
  return textWithBreaks(node, true).replace(/\s+/g, ' ').trim()
}

function textWithBreaks(root: Node, skipProtected = false): string {
  let text = ''
  const collect = (node: Node) => {
    if (skipProtected && isProtected(node)) return
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent
    else if (node instanceof Element && node.localName === 'br') text += '\n'
    else if (!(node instanceof Element && HIDDEN_TAGS.has(node.localName))) node.childNodes.forEach(collect)
  }
  collect(root)
  return text
}

// markdown-it also puts a newline after each <br>.
function plainText(node: Node): string {
  return textWithBreaks(node)
    .replace(/\n\s*\n/g, '\n')
    .trim()
}

function joinText(units: Unit[]) {
  return units.map(unit => unit.text).join(' ')
}

// Labels in model-written layouts have no room for a source line.
function isSentenceLike(text: string) {
  if (text.split(' ').length >= 6) return true
  const script = dominantScript(text)
  return (script === 'Han' || script === 'Kana' || script === 'Hangul') && [...text].length >= 20
}

// Words the source also has are names and glosses.
function isUntranslated(source: Unit[], translated: Unit[], context: Context) {
  if (!context.targetScripts) return false
  const sourceWords = new Set(source.flatMap(unit => [...unit.words]))
  const ownWords = translated.flatMap(unit => [...unit.words]).filter(word => !sourceWords.has(word))
  return scriptShare(ownWords.join(' '), context) < 1 / 3
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/\p{L}[\p{L}\p{M}'’-]*/gu) ?? []
}

function scriptShare(text: string, context: Context) {
  const cached = context.scriptShares.get(text)
  if (cached !== undefined) return cached
  let inside = 0
  let letters = 0
  for (const character of text) {
    const script = scriptOf(character)
    if (!script) continue
    letters += 1
    if (context.targetScripts?.includes(script)) inside += 1
  }
  const share = letters ? inside / letters : 0
  context.scriptShares.set(text, share)
  return share
}

function dominantScript(text: string): Script | null {
  const counts = new Map<Script, number>()
  for (const character of text) {
    const script = scriptOf(character)
    if (script) counts.set(script, (counts.get(script) ?? 0) + 1)
  }
  let best: Script | null = null
  for (const [script, count] of counts) {
    if (best === null || count > counts.get(best)!) best = script
  }
  return best
}

function scriptOf(character: string): Script | null {
  const code = character.charCodeAt(0)
  if (code < 128) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ? 'Latin' : null
  if (!/\p{Letter}/u.test(character)) return null
  if (/\p{Script=Latin}/u.test(character)) return 'Latin'
  if (/\p{Script=Hangul}/u.test(character)) return 'Hangul'
  if (/\p{Script=Han}/u.test(character)) return 'Han'
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(character)) return 'Kana'
  if (/\p{Script=Cyrillic}/u.test(character)) return 'Cyrillic'
  if (/\p{Script=Arabic}/u.test(character)) return 'Arabic'
  return 'Other'
}

function formatGlossesIn(node: Node, sourceLower: string) {
  if (node instanceof Text) {
    const parts = glossParts(node.data, sourceLower)
    if (parts.some(part => part.gloss)) {
      node.replaceWith(...parts.map(part => (part.gloss ? glossSpan(part.text) : document.createTextNode(part.text))))
    }
    return
  }
  if (node instanceof Element && (HIDDEN_TAGS.has(node.localName) || isProtected(node))) return
  for (const child of [...node.childNodes]) formatGlossesIn(child, sourceLower)
}

function glossSpan(text: string): HTMLElement {
  const gloss = document.createElement('span')
  gloss.className = `${SOURCE_CLASS} ${SOURCE_GLOSS_CLASS}`
  gloss.textContent = text
  return gloss
}

// Rewrites `Source(번역)` and `번역(Source)` as `번역 (Source)`.
function glossParts(text: string, sourceLower: string): { text: string; gloss: boolean }[] {
  const parts: { text: string; gloss: boolean }[] = []
  let result = ''
  let copied = 0
  const pushGloss = (body: string) => {
    parts.push({ text: result, gloss: false }, { text: ` (${body})`, gloss: true })
    result = ''
  }
  for (const match of text.matchAll(/[(（]([^()（）\n]{1,80})[)）]/g)) {
    const before = text.slice(copied, match.index)
    const inner = match[1].trim()
    const innerScript = dominantScript(inner)
    copied = match.index + match[0].length
    if (!innerScript) {
      result += before + match[0]
      continue
    }
    const previousScript = scriptOf([...before.trimEnd()].at(-1) ?? '')
    if (previousScript && previousScript !== innerScript && occursIn(inner, sourceLower)) {
      result += before.trimEnd()
      pushGloss(inner)
      continue
    }
    const echo = findEchoedSuffix(before, inner, innerScript, sourceLower)
    if (echo === null) {
      result += before + match[0]
      continue
    }
    result += before.slice(0, before.length - echo.length) + inner
    pushGloss(echo.text)
  }
  parts.push({ text: result + text.slice(copied), gloss: false })
  return parts.filter(part => part.text)
}

// The longest trailing run the source contains, spanning as many sentences as the gloss.
function findEchoedSuffix(
  before: string,
  gloss: string,
  glossScript: Script,
  sourceLower: string,
): { text: string; length: number } | null {
  const trimmed = before.trimEnd()
  let sentenceEnds = gloss.match(/[.!?…。！？](?=\s*\S)/gu)?.length ?? 0
  let start = trimmed.length
  while (start > 0 && /[.!?…]/.test(trimmed[start - 1])) start -= 1
  while (start > 0) {
    const character = trimmed[start - 1]
    if (/[.!?…]/.test(character) && sentenceEnds > 0) sentenceEnds -= 1
    else if (!/[\p{L}\p{M}\p{N}'’\- ,;:、，—–]/u.test(character) || scriptOf(character) === glossScript) break
    start -= 1
  }
  const run = trimmed.slice(start)
  for (const { index } of run.matchAll(/\S+/g)) {
    const candidate = run.slice(index)
    if (/^[\p{L}\p{N}]/u.test(candidate) && occursIn(candidate, sourceLower)) {
      return { text: candidate, length: before.length - start - index }
    }
  }
  return null
}

function occursIn(text: string, sourceLower: string) {
  return (text.match(/\p{L}/gu)?.length ?? 0) >= 2 && sourceLower.includes(text.toLowerCase())
}

function sourceLine(groups: Node[][]): HTMLElement {
  const line = document.createElement('span')
  line.className = `${SOURCE_CLASS} ${SOURCE_LINE_CLASS}`
  groups.forEach((nodes, index) => {
    if (index > 0) line.append(document.createElement('br'))
    const copies = nodes.flatMap(node => textCopy(node) ?? [])
    // Newlines and indentation would show in pre-wrap blocks.
    const blank = (copy: Node | undefined) => copy instanceof Text && !copy.data.trim()
    while (blank(copies[0])) copies.shift()
    while (blank(copies.at(-1))) copies.pop()
    const [head, tail] = [copies[0], copies.at(-1)]
    if (head instanceof Text) head.data = head.data.trimStart()
    if (tail instanceof Text) tail.data = tail.data.trimEnd()
    line.append(...copies)
  })
  return line
}

// Drops media and controls along with any box they leave empty.
function textCopy(node: Node): Node | null {
  if (node instanceof Text) return node.cloneNode()
  if (!(node instanceof Element) || HIDDEN_TAGS.has(node.localName) || node.matches(NOT_COPIED_SELECTOR)) return null
  const copy = node.cloneNode() as Element
  if (node.localName === 'br') return copy
  copy.removeAttribute('id')
  for (const child of node.childNodes) {
    const childCopy = textCopy(child)
    if (childCopy) copy.append(childCopy)
  }
  return textWithBreaks(copy).trim() ? copy : null
}

function markAsSource(node: Node): Node {
  if (node instanceof Element) {
    node.classList.add(SOURCE_CLASS)
    return node
  }
  const wrapper = document.createElement('span')
  wrapper.className = SOURCE_CLASS
  wrapper.append(node)
  return wrapper
}
export interface BilingualSelection {
  original: string
  translation: string
}
interface SelectedText {
  text: string
  block: Element | null
  whole?: boolean
}

// A pair the selection touches counts whole on both sides.
export function splitBilingualSelection(range: Range): BilingualSelection {
  const ancestor = range.commonAncestorContainer
  const root = ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentNode
  if (!root) return { original: '', translation: '' }
  const original: SelectedText[] = []
  const translation: SelectedText[] = []
  const seenPairs = new Set<string>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.currentNode as Node | null; node; node = walker.nextNode()) {
    const isBreak = node instanceof Element && node.localName === 'br'
    if (!(node instanceof Text) && !isBreak) continue
    if (!range.intersectsNode(node) || node.parentElement?.closest(HIDDEN_SELECTOR)) continue
    const pairHolder = node.parentElement?.closest(`[${PAIR_ATTRIBUTE}]`)
    if (pairHolder) {
      const id = pairHolder.getAttribute(PAIR_ATTRIBUTE)!
      if (seenPairs.has(id)) continue
      seenPairs.add(id)
      const first = pairHolder.hasAttribute(PAIR_SOURCE_ATTRIBUTE)
        ? pairHolder
        : pairHolder.ownerDocument.querySelector(`[${PAIR_ATTRIBUTE}="${id}"][${PAIR_SOURCE_ATTRIBUTE}]`)
      original.push({ text: first?.getAttribute(PAIR_SOURCE_ATTRIBUTE) ?? '', block: pairHolder, whole: true })
      translation.push({
        text: first?.getAttribute(PAIR_TRANSLATION_ATTRIBUTE) ?? '',
        block: pairHolder,
        whole: true,
      })
      continue
    }
    if (node.parentElement?.closest(`.${SOURCE_GLOSS_CLASS}`)) continue
    let text = '\n'
    if (node instanceof Text) {
      const end = node === range.endContainer ? range.endOffset : node.data.length
      text = node.data.slice(node === range.startContainer ? range.startOffset : 0, end)
    }
    const block = node.parentElement?.closest(BLOCK_SELECTOR) ?? node.parentElement
    const side = node.parentElement?.closest(BILINGUAL_SOURCE_SELECTOR) ? original : translation
    if (!text.trim() && side.at(-1)?.block !== block) continue
    side.push({ text, block })
  }
  return { original: joinSelected(original), translation: joinSelected(translation) }
}

function joinSelected(pieces: SelectedText[]): string {
  const blocks: SelectedText[] = []
  for (const piece of pieces) {
    const last = blocks.at(-1)
    if (last && !last.whole && !piece.whole && last.block === piece.block) last.text += piece.text
    else blocks.push({ ...piece })
  }
  return blocks
    .map(({ text, whole }) => (whole ? text : text.replace(/\n\s*\n/g, '\n').trim()))
    .filter(Boolean)
    .join('\n\n')
}
