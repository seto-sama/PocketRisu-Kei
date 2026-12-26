import { ToolError } from './toolError'
import { fillCharacterDefaults } from '../../../shared/characterDefaults.mjs'
import { defaultCBSRegisterArg } from '../cbs'
import { dateTimeFormat, makeArray, parseArray, parseDict } from '../parser/cbsCore'
import { createChatScopedCbs } from '../parser/cbsScoped'
import { calculateExpression } from '../process/calculate'
import { risuChatParser } from '../parser/cbsParser'
import { applyRegexScripts } from '../process/regexScriptCore'
import { loadLoreBookV3Prompt } from '../process/lorebook.svelte'
import type { character, Chat, Database } from '../storage/database.svelte'
import { closestAsset } from '../parser/chatAssets.svelte'
import { getEnabledModules } from '../process/moduleSelection'

const MAX_PREVIEW_CHARS = 20000
const MAX_LORE_PROMPT_CHARS = 600

// All nested CBS calls, including history and variable lookups, must stay in the sample.
function sampleParser() {
  const card: character = fillCharacterDefaults({})
  return createChatScopedCbs({} as Database, card, card.chats[0], () => ({
    ...defaultCBSRegisterArg,
    dateTimeFormat,
    makeArray,
    parseArray,
    parseDict,
    calcString: calculateExpression,
  }))
}

// Dry runs: runVar stays off so no variable changes, and chatID -1 keeps @@inject and @@repeat_back inert.
export function previewText(
  card: character | null,
  args: { text: string; find: string; replace: string; flags: string },
) {
  const parse = card ? (text: string) => risuChatParser(text, { chara: card }) : sampleParser()
  if (!args.find) return parse(args.text).slice(0, MAX_PREVIEW_CHARS)
  let failure: unknown
  const output = applyRegexScripts(
    args.text,
    [{ comment: '', in: args.find, out: args.replace, type: 'editdisplay', ableFlag: !!args.flags, flag: args.flags }],
    'editdisplay',
    { chatID: -1, parse, getTarget: () => undefined, onError: error => (failure = error) },
  )
  if (failure) {
    if (!card && failure instanceof SyntaxError) throw new ToolError(failure.message)
    throw failure
  }
  return output.slice(0, MAX_PREVIEW_CHARS)
}

// Matches the active lorebook preview: activation state is read, never recorded.
export async function activeLorebook(card: character, chat: Chat) {
  const { actives } = await loadLoreBookV3Prompt({ character: card, chat, updateActivationState: false })
  return actives.map(lore => ({
    source: lore.source,
    position: lore.pos === 'depth' || lore.pos === 'reverse_depth' ? `${lore.pos} ${lore.depth}` : lore.pos || 'lore',
    inject: lore.inject ? { operation: lore.inject.operation, location: lore.inject.location } : undefined,
    role: lore.role,
    order: lore.order,
    matches: lore.matches?.map(match => match.keyword).filter(Boolean),
    prompt: lore.prompt.slice(0, MAX_LORE_PROMPT_CHARS),
  }))
}

// Resolves names the way the chat does: exact names from every source, close misspellings from card assets only.
export function assetChecker(db: Database, card: character, chat: Chat | undefined) {
  const names = new Set(
    [
      ...(card.additionalAssets ?? []),
      ...(card.emotionImages ?? []),
      ...getEnabledModules(db, card, chat).flatMap(m => m.assets ?? []),
    ].map(asset => asset[0].toLocaleLowerCase()),
  )
  return (name: string) => names.has(name.toLocaleLowerCase()) || !!closestAsset(card.additionalAssets ?? [], name)
}
