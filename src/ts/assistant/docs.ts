import { ToolError } from './toolError'
import { getCBSDocumentation } from '../cbsDocumentation'
import { LUA_CALLBACKS, luaApis } from './luaApis'

// Written from this app's runtime (lorebook.svelte.ts, regexScriptCore.ts, luaCore.ts, triggers.ts); keep in step with it.
const guides = {
  lorebook: `Lorebook entries live in card.globalLore, the room's localLore and enabled modules' lorebook.
Fields: key (comma-separated keywords), secondkey with selective=true (both must match), alwaysActive (no keyword needed), useRegex (keys are regular expressions), insertorder (also the default priority), activationPercent, mode (normal, constant, multiple, child, folder; folders group entries and are not prompts).
Keywords are searched in recent messages up to the scan depth. Under the lore token budget, higher priority entries are kept first; kept entries are then placed by insertorder.
Decorators go on their own lines at the top of content, @@name args:
- @@depth N / @@reverse_depth N: insert at that depth from the end / start of the chat. @@end: at the very end.
- @@role user|assistant|system: role of the inserted message.
- @@position after_desc|before_desc|personality|scenario|pt_<name>: insert at that prompt position.
- @@scan_depth N: messages to search for keywords.
- @@activate / @@dont_activate: force on / off. @@probability N: N% chance.
- @@activate_only_after N / @@activate_only_every N: only once the chat has N messages / every N messages.
- @@keep_activate_after_match / @@dont_activate_after_match: stay on / off after the first match.
- @@is_greeting N: only with greeting N.
- @@additional_keys k1 k2: one of these must also match, besides the main keys. @@exclude_keys k1 k2: stays off if any of these matches. @@exclude_keys_all k1 k2: stays off only if all of them match.
- @@match_full_word / @@match_partial_word.
- @@priority N; @@ignore_on_max_context (dropped first when over budget).
- @@recursive / @@unrecursive: whether its content can activate other entries; @@no_recursive_search: not activated by other entries.
- @@inject_lore <entry comment> / @@inject_at <location>, with @@inject_replace <text> or @@inject_prepend <text>: put the content into another entry or location instead of the prompt.
- @@disable_ui_prompt post_history_instructions|system_prompt.`,
  regex: `Regex scripts (card customscript, module regex, preset regex) replace text: in is the pattern, out the replacement ($1 groups, $n newline, {{data}} the match); out is CBS-parsed after replacing.
type, several separated by commas or disabled alone: editinput (user input before sending), editoutput (model output when received), editprocess (the prompt only, not stored), editdisplay (display only), edittrans (translated display).
Flags apply when ableFlag is true: regex flags (g, i, m, s, u...) plus <...> meta groups, e.g. <order 5> (higher runs first), <cbs> (CBS-parse the pattern first), <move_top>, <move_bottom>, <inject>, <no_end_nl>.
An out starting with @@move_top or @@move_bottom moves the match. For an indexed message, @@inject or <inject> removes the match from the result. Outside editdisplay it also writes the text before removal into the message. @@repeat_back end|start|end_nl|start_nl copies the same role's previous match when this message has none.`,
  trigger: `Triggers live in card.triggerscript and module trigger. A card is in Lua mode when it has a single trigger whose effect is { type: "triggerlua", code }; edit that code rather than adding triggers.
Trigger type: start (a reply is requested), input (the user sends), output (a reply arrives), display, request, manual (run by name).
Block triggers have conditions and effects; the cbs section of list shows their structure.`,
}

const MAX_CBS_RESULTS = 40

export function readDocs(topic: string, query: string): string {
  if (topic === 'lua') return luaGuide()
  if (topic === 'cbs') return cbsGuide(query.trim().toLowerCase())
  if (topic in guides) return guides[topic as keyof typeof guides]
  throw new ToolError('Unknown topic')
}

function cbsGuide(query: string) {
  const docs = getCBSDocumentation()
  const syntax = `CBS is written {{name::arg1::arg2}}; blocks are {{#if cond}}...{{:else}}...{{/if}}, {{#when ...}}, {{#each list as item}}...{{/each}}. Names ignore case, spaces, _ and -.`
  if (!query) return `${syntax}\nAll functions (query a name for details): ${docs.map(doc => doc.name).join(', ')}`
  const found = docs.filter(doc =>
    [doc.name, ...doc.aliases, doc.description].some(text => text.toLowerCase().includes(query)),
  )
  if (!found.length) return `${syntax}\nNo function matches "${query}".`
  const shown = found
    .slice(0, MAX_CBS_RESULTS)
    .map(doc => `${doc.name}${doc.aliases.length ? ` (${doc.aliases.join(', ')})` : ''}: ${doc.description}`)
  const more = found.length > MAX_CBS_RESULTS ? `\n${found.length - MAX_CBS_RESULTS} more; narrow the query.` : ''
  return `${syntax}\n${shown.join('\n')}${more}`
}

function luaGuide() {
  const { declared, prelude } = luaApis()
  return `Lua 5.4 runs from a trigger whose effect is triggerlua. The runtime calls these functions when the card defines them: onStart(id) when a reply is requested, onInput(id) when the user sends, onOutput(id) when a reply arrives, onButtonClick(id, data) for risu-btn buttons, onFormSubmit(id, data, meta) for forms, and a function named after a manual trigger. listenEdit(type, func) registers a listener called as func(id, value, meta) that returns the new value: text for editInput, editOutput and editDisplay, the request's message list for editRequest.
Pass the id the callback received as the first argument of the APIs; many are async and return promises (use :await() inside async(function() ... end)).
Callbacks: ${LUA_CALLBACKS.join(', ')}.
Helpers: ${prelude.map(fn => `${fn.name}(${fn.params})`).join(', ')}.
APIs: ${declared.join(', ')}.`
}
