import { setImmediate } from 'node:timers/promises'
import { cacheBatchSize, llmTranslateCachePrefix } from '../shared/cacheStorage.mjs'
import { inlayTokenRegex } from '../shared/contentReferences.mjs'
import { htmlTagPattern } from '../shared/html.mjs'
import { maskTranslationSource } from '../shared/translationMask.mjs'

const MIN_RUN_LENGTH = 12
const ANCHORS_PER_SOURCE = 3
// Bounds the work for lines that many sources repeat.
const SOURCES_PER_ANCHOR = 10

const tags = new RegExp(htmlTagPattern.source, 'g')
const separatingTag =
  /^(?:address|article|aside|blockquote|br|d[dlt]|details|div|fig(?:caption|ure)|footer|h[1-6r]|header|li|main|[ou]l|p|pre|section|summary|t(?:able|body|[dhr]|head|foot))$/i

const withoutTags = text => text.replace(tags, (_tag, _closing, name) => (separatingTag.test(name) ? '\n' : ''))

function wording(text, exactOnly) {
  const runs = withoutTags(maskTranslationSource(text).source.replace(inlayTokenRegex, ''))
    .replace(/[*_~`]/g, '')
    .split(/[^\p{L}\p{N} ]+/u)
    .map(run => run.trim())
    .filter(Boolean)
  return { whole: runs.join('\n'), runs: exactOnly ? null : new Set(runs.filter(run => run.length >= MIN_RUN_LENGTH)) }
}

function addTranslation(index, source, match) {
  const { whole, runs } = wording(source, index.exactOnly)
  if (!whole) return
  index.exact.set(whole, match)
  if (!runs?.size) return
  const sorted = [...runs].sort((a, b) => b.length - a.length)
  const translation = { runs: sorted, match, length: totalLength(sorted) }
  for (const run of sorted.slice(0, ANCHORS_PER_SOURCE)) {
    const sources = index.byRun.get(run)
    if (!sources) index.byRun.set(run, [translation])
    else if (sources.length < SOURCES_PER_ANCHOR) sources.push(translation)
  }
}

// Partial matches could expose a hidden chat.
export async function findTranslations(kvPage, literal, excerpt, exactOnly, isCancelled) {
  const index = { exact: new Map(), byRun: new Map(), exactOnly }
  const bytes = literal && Buffer.from(JSON.stringify(literal).slice(1, -1))
  let after = ''
  while (!isCancelled()) {
    const rows = kvPage(llmTranslateCachePrefix, after, cacheBatchSize)
    for (const { value } of rows) {
      const buffer = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      if (bytes && !buffer.includes(bytes)) continue
      let entry
      try {
        entry = JSON.parse(buffer.toString())
      } catch {
        continue
      }
      if (typeof entry?.key !== 'string' || typeof entry.value !== 'string') continue
      const match = excerpt(withoutTags(entry.value))
      if (match) addTranslation(index, entry.key, match)
    }
    if (rows.length < cacheBatchSize) break
    after = rows.at(-1).key
    await setImmediate()
  }
  return index.exact.size ? message => translationOf(message, index) : null
}

const totalLength = runs => runs.reduce((sum, run) => sum + run.length, 0)

function translationOf(message, index) {
  const { whole, runs } = wording(message, index.exactOnly)
  const exact = index.exact.get(whole)
  if (exact || !runs) return exact
  // Sharing half or less can be a coincidence, such as a repeated status line.
  let bestShare = 0.5
  let best
  for (const run of runs) {
    for (const source of index.byRun.get(run) ?? []) {
      const shared = source.runs.filter(sourceRun => runs.has(sourceRun))
      const share = totalLength(shared) / source.length
      if (share > bestShare) {
        bestShare = share
        best = source.match
      }
    }
  }
  return best
}
