import { getAbortSignal } from 'svelte'
import type { character, Chat } from './storage/database.svelte'
import { chatCbsParser } from './parser/cbsParser'
import { parseAdditionalAssets } from './parser/chatAssets.svelte'
import { sanitizeOnboardingHtml } from './parser/htmlSanitize'
import { parseInlayAssets } from './parser/inlayRender'
import { renderRevision } from './stores.svelte'

interface OnboardingSource {
  html: () => string
  character: () => character
  chat: () => Chat | undefined
}

// CBS is synchronous, so $derived tracks the variables it reads and equal output skips sanitizing and the DOM.
// Styles are scoped to `.chattext`, so callers must render inside one.
export function createOnboardingRender(source: OnboardingSource) {
  // Null until assets are ready.
  let prepared = $state.raw<string | null>(null)
  $effect(() => {
    const html = source.html()
    prepared = null
    if (!html) return
    const signal = getAbortSignal()
    parseAdditionalAssets(html, source.character(), 'normal', { ch: -1, showImages: true })
      .catch(error => {
        console.error(error)
        return ''
      })
      .then(result => {
        if (!signal.aborted) prepared = result
      })
  })

  const parseCbs = (text: string) => {
    const chara = source.character()
    return chatCbsParser(chara, source.chat)(text, { chara })
  }
  const expanded = $derived.by(() => {
    if (!prepared) return prepared
    // Module caches and random values change without a signal.
    void renderRevision.display
    try {
      return parseInlayAssets(parseCbs(prepared), false)
    } catch (error) {
      console.error(error)
      return ''
    }
  })
  const html = $derived(expanded && sanitizeOnboardingHtml(expanded, parseCbs))
  return {
    get html() {
      return html
    },
  }
}
