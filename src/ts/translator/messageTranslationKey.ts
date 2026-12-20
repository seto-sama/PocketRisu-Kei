import type { MarkdownRenderMode } from '../parser/types'
import { DBState } from '../stores.svelte'
import { getTranslationSourceKey } from './translationMask'

export type ParseMessageMarkdown = (data: string, mode: MarkdownRenderMode) => Promise<string>

export async function getMessageTranslationKey(display: string, parse: ParseMessageMarkdown) {
  return getTranslationSourceKey(
    DBState.db.translateBeforeHTMLFormatting ? display : await parse(display, 'pretranslate'),
  )
}
