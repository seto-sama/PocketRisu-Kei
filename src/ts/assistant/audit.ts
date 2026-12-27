import { assetRegex } from '../parser/assetRegex'
import { getEnabledModules } from '../process/moduleSelection'
import { parseRegexScript } from '../process/regexScriptCore'
import type { customscript } from '../storage/database.svelte'
import { fields, loreGroups, regexGroups, searchSections } from './fields'
import { maskPattern } from './displayMask'
import { maskDefaultVariables, maskLoreKeys, maskLua, type MaskSession } from './structureMask'
import type { Context, Field } from './types'

// Counts only; nested CBS inside names or regex escapes make a full parse here unreliable.
function cbsIssue(text: string) {
  const opens = text.split('{{').length - 1
  const closes = text.split('}}').length - 1
  if (opens !== closes) return opens > closes ? 'has an unclosed {{' : 'has a stray }}'
  const blocks = (text.match(/{{#/g) ?? []).length
  // {{// ...}} is a comment, not a block end.
  const ends = (text.match(/{{\/(?!\/)/g) ?? []).length
  if (blocks !== ends) return `opens ${blocks} CBS blocks but closes ${ends}`
  return null
}

function regexIssue(script: customscript, session: MaskSession | null) {
  if (!script.in) return null
  const { actions, flag } = parseRegexScript(script)
  if (actions.includes('cbs')) return null
  try {
    new RegExp(script.in, flag)
    return null
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!session) return message
    // V8 quotes the entire pattern. Keep the reason only when we can separate it exactly.
    const prefix = 'Invalid regular expression: /' + script.in + '/' + flag + ': '
    const reason = message.startsWith(prefix) ? message.slice(prefix.length) : 'does not compile'
    return maskPattern(session, script.in) + ' — ' + reason
  }
}

// Static checks only: nothing runs, so Lua syntax is left to the runtime.
export function auditCard(ctx: Context, session: MaskSession | null) {
  const assetExists = ctx.assetExists
  const findings: { level: 'error' | 'warn'; key: string; issue: string }[] = []
  const label = (text: string) => (session ? session.reference(text) : text)
  for (const section of searchSections) {
    if (section === 'settings') continue
    let entries: Map<string, Field>
    try {
      entries = fields(ctx, section, 0).entries
    } catch {
      continue
    }
    for (const [key, { value, mask }] of entries) {
      // Patterns and Lua may use braces literally. Auditing opaque data would reveal its contents.
      if (typeof value !== 'string' || mask === maskLua || mask === maskPattern) continue
      if (session && (mask === 'opaque' || mask === maskDefaultVariables || mask === maskLoreKeys)) continue
      const issue = cbsIssue(value)
      if (issue) findings.push({ level: 'error', key, issue })
      for (const [, kind, asset] of value.matchAll(assetRegex)) {
        if (kind === 'source' || asset.includes('{{') || assetExists?.(asset) !== false) continue
        findings.push({ level: 'warn', key, issue: `references a missing asset ${label(asset)}` })
      }
    }
  }
  const modules = getEnabledModules(ctx.db, ctx.card, ctx.chat)
  for (const [source, rows] of Object.entries(regexGroups(ctx, modules))) {
    for (const { index, script } of rows) {
      const issue = regexIssue(script, session)
      if (issue) findings.push({ level: 'error', key: 'cbs.' + source + '.' + index + '.in', issue })
    }
  }
  for (const [source, list] of Object.entries(loreGroups(ctx, modules))) {
    const folders = new Set(list?.filter(entry => entry.mode === 'folder').map(entry => entry.key))
    list?.forEach((entry, i) => {
      const key = `lorebook.${source}.${i}`
      if (entry.folder && !folders.has(entry.folder)) {
        findings.push({ level: 'warn', key, issue: 'is in a folder that no longer exists' })
      }
      if (entry.mode === 'normal' && !entry.alwaysActive && !entry.key.trim() && !/@@activate\b/.test(entry.content)) {
        findings.push({ level: 'warn', key, issue: 'has no keys and is not always active, so it never activates' })
      }
    })
  }
  return JSON.stringify({ findings })
}
