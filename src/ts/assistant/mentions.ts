import { language } from 'src/lang'
import { createEntityId } from '../id'
import { getEnabledModules } from '../process/moduleSelection'
import { getCurrentCharacter, getCurrentChat, getDatabase, getToggleTemplate } from '../storage/database.svelte'
import { assistantToggles, chatVariables, loreGroups, presetGroups, regexGroups } from './fields'
import { isLoaded } from './room'

export type Mention = {
  prefix: string
  label: string
  detail: string
  description?: string
  // Local identity catches a different item taking the same position while drafting.
  identity: string | object
}

// Items without persistent IDs can only be recognised until the next reload.
const localIds = new WeakMap<object, string>()
function targetId({ label, identity }: Mention) {
  if (typeof identity === 'object') {
    if (!localIds.has(identity)) localIds.set(identity, createEntityId())
    identity = localIds.get(identity)
  }
  return JSON.stringify([label, identity])
}

export type MentionTargets = Record<string, string>

// The items a sent question refers to that are still in the same place.
export const mentionedItems = (choices: Mention[], targets: MentionTargets) =>
  choices.filter(item => Object.hasOwn(targets, item.prefix) && targets[item.prefix] === targetId(item))

// Only the outgoing history changes. A position can be reused after a reorder or room switch.
export function checkMentionHistory(sent: string, targets: MentionTargets, current: Map<string, Mention>) {
  return sent.replace(/@\[([\w.|]+)\]/g, (raw, group: string) => {
    const stale = group.split('|').some(prefix => {
      if (!Object.hasOwn(targets, prefix)) return false
      const item = current.get(prefix)
      return !item || targets[prefix] !== targetId(item)
    })
    return stale ? '[expired mention]' : raw
  })
}

export function mentionChoices(): Mention[] {
  const card = getCurrentCharacter()
  if (!card) return []
  const db = getDatabase()
  const chat = getCurrentChat()
  const choices: Mention[] = []
  function add(prefix: string, label: string, kind: string, identity: Mention['identity'], description?: string) {
    label = label?.trim()
    if (!label) return
    const detail = kind + ' #' + (Number(prefix.split('.').at(-1)) + 1)
    choices.push({ prefix, label, detail, identity, description })
  }
  if (isLoaded(chat)) {
    for (const { prefix, key, value } of assistantToggles(getToggleTemplate(db, card, chat))) {
      add(prefix, value, language.assistant.toggle, key, key)
    }
    for (const { prefix, key } of chatVariables(chat)) {
      add(prefix, key, language.chatVariables, chat.id || chat)
    }
  }
  const presetLabels = {
    prompt: language.promptPresets,
    model: language.modelPresets,
    memory: language.HypaMemory,
    translation: language.translator,
    image: language.imageGenerationPreset,
    reference: language.imageReferencePreset,
    style: language.imageStylePreset,
    tts: language.ttsPreset,
    theme: language.themePresets,
    toggle: language.togglePresetList,
  } satisfies Record<keyof ReturnType<typeof presetGroups>, string>
  for (const [kind, list] of Object.entries(presetGroups(db))) {
    list?.forEach((preset, i) => {
      const id = 'id' in preset && preset.id
      const detail = 'promptPresetName' in preset ? preset.promptPresetName : undefined
      add('presets.' + kind + '.' + i, preset.name, presetLabels[kind], id || preset, detail)
    })
  }
  db.personas?.forEach((persona, i) => {
    const live = i === db.selectedPersona
    const name = live ? db.username : persona.name
    add('persona.' + i, name, language.persona, persona.id, live ? db.userNote : persona.note)
  })
  const sources = {
    preset: language.presets,
    card: language.character,
    local: language.Chat,
    module: language.module.singular,
  }
  const modules = getEnabledModules(db, card, chat)
  const ctx = { db, card, chat }
  for (const [source, entries] of Object.entries(loreGroups(ctx, modules))) {
    if (source === 'local' && !isLoaded(chat)) continue
    const kind = sources[source] + ' ' + language.loreBook
    entries?.forEach((entry, i) => {
      const prefix = 'lorebook.' + source + '.' + i
      const identity = source === 'local' ? entry : entry.id || entry
      add(prefix, entry.comment, kind, identity)
      if (entry.mode === 'folder' || entry.alwaysActive) return
      const keys = (field: 'key' | 'secondkey', label: string) => {
        entry[field]
          ?.split(',')
          .forEach((word, j) =>
            add(prefix + '.' + field + '.' + j, word, kind + ' #' + (i + 1) + ' · ' + label, identity, entry.comment),
          )
      }
      keys('key', language.activationKeys)
      if (entry.selective) keys('secondkey', language.SecondaryKeys)
    })
  }
  for (const [source, scripts] of Object.entries(regexGroups(ctx, modules))) {
    const kind = sources[source] + ' ' + language.moduleRegexLabel
    scripts?.forEach((script, i) =>
      add('cbs.' + source + '.' + i, script.comment || script.in || script.type, kind, script, script.type),
    )
  }
  return choices
}

export const mentionText = ({ label, detail }: Mention) => `@[${label} · ${detail}]`

// The variable editor shows the stored key ($name), while CBS uses name.
export function mentionLabel({ prefix, label }: Mention, query: string) {
  return prefix.startsWith('chat.var.') && !query.startsWith('$') ? label.replace(/^\$/, '') : label
}

const mentionEnd = /^(?:[은는이가을를와과도만의로랑]|으로|에서?|이랑|하고)?(?![\p{L}\p{N}_])/u

// Take all ties for the longest complete name. Never submit an unfinished search as plain text.
function typedMentions(rest: string, choices: Mention[]) {
  const query = rest.match(/^[^\s@]+/)?.[0].toLowerCase()
  const items: Mention[] = []
  let length = 0
  let incomplete = false
  for (const item of choices) {
    const label = mentionLabel(item, rest)
    if (!label || label.length < length) continue
    const lower = label.toLowerCase()
    const starts = rest.slice(0, label.length).toLowerCase() === lower
    if (!starts || !mentionEnd.test(rest.slice(label.length))) {
      if (starts || (query && lower.includes(query))) incomplete = true
      continue
    }
    if (label.length > length) items.length = 0
    length = label.length
    items.push(item)
  }
  return !length && incomplete ? null : { length, items }
}

export function resolveMentions(question: string, choices: Mention[], selected: Mention[]) {
  let mentionTargets: MentionTargets | undefined
  let sent = ''
  let end = 0
  function record(item: Mention) {
    mentionTargets ??= {}
    mentionTargets[item.prefix] = targetId(item)
    return item.prefix
  }
  for (const { index } of question.matchAll(/@/g)) {
    if (index < end || question[index - 1] === '\\') continue
    const picked = selected.find(item => question.startsWith(mentionText(item), index))
    if (picked) {
      const current = choices.find(item => item.prefix === picked.prefix)
      if (!current || targetId(current) !== targetId(picked)) return null
      sent += question.slice(end, index) + '@[' + record(current) + ']'
      end = index + mentionText(picked).length
      continue
    }
    const rest = question.slice(index + 1)
    if (/^\[[^@\n]* · /.test(rest)) return null
    if (index && /[\p{L}\p{N}_@]/u.test(question[index - 1])) continue
    const match = typedMentions(rest, choices)
    if (!match) return null
    if (!match.length) continue
    sent += question.slice(end, index) + '@[' + match.items.map(record).join('|') + ']'
    end = index + 1 + match.length
  }
  return { shown: question, sent: sent + question.slice(end), mentionTargets }
}
