import { ToolError } from './toolError'
import { getChatBoundPersona, getChatBoundPromptPreset } from '../chatBindingState'
import { listImageStylePresets } from '../imageGeneration/stylePresets'
import { getEnabledModules } from '../process/moduleSelection'
import {
  groupRegexScripts,
  regexScriptGroupType,
  setRegexScriptTypes,
  syncRegexScriptGroup,
} from '../process/regexScriptGroups'
import type { character, Chat, customscript, Database, Message, RisuPersona } from '../storage/database.svelte'
import { getInlayIds } from '../util/inlayTokens'
import { parseToggleSyntax } from '../util/toggleSyntax'
import { listBindings } from './bindings'
import { contents, knownRegexType, parseRegexType } from './creation'
import { maskCss, maskFlags, maskHtml, maskPattern } from './displayMask'
import { maskDefaultVariables, maskLoreKeys, maskLua } from './structureMask'
import type { Item } from './itemProposals'
import { loadedRoom } from './room'
import { placeText } from './textPlace'
import type { Context, Field, Scalar } from './types'

export const HISTORY_PAGE = 20

export const searchSections = ['profile', 'chat', 'modules', 'persona', 'lorebook', 'cbs', 'lua', 'prompt', 'settings']

export function historyIndexes(chat: Chat, offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new ToolError('Invalid history offset')
  const last = chat.message.length - offset
  return Array.from({ length: Math.min(last, HISTORY_PAGE) }, (_, i) => last - 1 - i)
}

export function messageInlayIds(message: Message) {
  return getInlayIds(message.kind === 'imageGeneration' ? [message.data, ...(message.swipes ?? [])] : message.data)
}

export function loreGroups({ card, chat }: Context, modules: Database['modules']) {
  return { card: card.globalLore, local: chat?.localLore, module: modules.flatMap(m => m.lorebook ?? []) }
}

// A script with several types is stored as one record per type, but shown once under the position of its first record.
export function regexGroups({ db, card }: Context, modules: Database['modules']) {
  const rows = (...lists: customscript[][]) => {
    let start = 0
    return lists.flatMap((list = []) => {
      const from = start
      start += list.length
      return groupRegexScripts(list).map(group => ({
        index: from + group.indexes[0],
        script: group.scripts[0],
        type: regexScriptGroupType(group),
        sync: () => syncRegexScriptGroup(group),
        setTypes: (types: string[]) => list.splice(0, list.length, ...setRegexScriptTypes(list, group, types)),
      }))
    })
  }
  return { preset: rows(db.presetRegex), card: rows(card.customscript), module: rows(...modules.map(m => m.regex)) }
}

export function presetGroups(db: Database) {
  return {
    prompt: db.botPresets,
    model: db.modelPresets,
    memory: db.hypaV3Presets,
    translation: db.translatorPresets,
    image: db.imageGenerationPresets,
    reference: db.imageReferencePresets,
    style: listImageStylePresets(db),
    tts: db.ttsPresets,
    theme: db.themePresets,
    toggle: db.togglePresets,
  }
}

export function chatVariables(chat: Chat) {
  return Object.keys(chat.scriptstate ?? {}).map((key, i) => ({
    prefix: 'chat.var.' + i,
    name: key.replace(/^\$/, ''),
    key,
  }))
}

export function assistantToggles(template: string) {
  return parseToggleSyntax(template).flatMap((toggle, index) =>
    toggle.type === undefined || toggle.type === 'text' || toggle.type === 'textarea' || toggle.type === 'select'
      ? [{ ...toggle, prefix: 'toggles.' + index }]
      : [],
  )
}

// Only fields registered here can become edit targets. Never traverse a model-provided path.
export function fields(ctx: Context, section: string, offset: number, items?: Map<string, Item>) {
  const { db, card, chat, history, settings, bookmarks } = ctx
  const entries = new Map<string, Field>()
  const info: Record<string, unknown>[] = []
  function readOnlyName(prefix: string, owner: { name?: string }) {
    if (typeof owner?.name === 'string') {
      entries.set(prefix + '.name', { owner, prop: 'name', value: owner.name, mask: 'visible' })
    }
  }
  function add<T extends object>(
    prefix: string,
    owner: T,
    key: keyof T,
    options: Pick<
      Field,
      'mask' | 'range' | 'decimal' | 'message' | 'local' | 'assetPath' | 'choices' | 'place' | 'preset'
    > & {
      // Replaces the identity of a field that is stored away from the item it belongs to.
      owner?: object
      prop?: string
      text?: boolean
      fallback?: Scalar
      onSet?: () => void
    } = {},
    name = String(key),
  ) {
    // Optional text fields read as empty so they can still be filled in.
    const value = owner[key] ?? (options.text ? '' : options.fallback)
    if (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number') return
    entries.set(prefix + '.' + name, {
      owner,
      prop: String(key),
      value,
      ...options,
      set: next => {
        owner[key] = next as T[keyof T]
        options.onSet?.()
      },
    })
  }
  let nextMessage: number | null = null
  switch (section) {
    case 'presets':
      for (const [kind, list] of Object.entries(presetGroups(db))) {
        list?.forEach((preset, i) => readOnlyName('presets.' + kind + '.' + i, preset))
      }
      break
    case 'bindings':
      listBindings(ctx, entries, info)
      break
    case 'toggles': {
      loadedRoom(chat)
      const saved = db.disableToggleBinding ? undefined : chat.savedToggleValues
      for (const toggle of assistantToggles(ctx.toggleTemplate())) {
        const { prefix } = toggle
        const key = 'toggle_' + toggle.key
        const options = toggle.type === 'select' ? toggle.options : undefined
        const choices = options ? options.map((_, i) => String(i)) : toggle.type ? undefined : ['0', '1']
        info.push({ prefix, name: toggle.value, toggleKey: toggle.key, type: toggle.type ?? 'switch', options })
        add(prefix, db.globalChatVariables, key, { choices, fallback: choices ? '0' : '' }, 'live')
        if (saved && key in saved) add(prefix, saved, key, { choices, local: true }, 'saved')
      }
      break
    }
    case 'characters':
      // Names are masked here; only the card being worked on shows its own.
      db.characters.forEach((other, i) => {
        if (!other.trashTime) info.push({ prefix: 'characters.' + i, name: other.name, current: other === card })
      })
      break
    case 'rooms':
      card.chats.forEach((room, index) => {
        info.push({
          prefix: 'rooms.' + index,
          name: room.name,
          current: room === chat,
          messages: room._placeholder ? undefined : room.message.length,
        })
      })
      break
    case 'bookmarks': {
      loadedRoom(chat)
      if (!chat.id || !bookmarks) throw new ToolError('Room bookmarks are unavailable')
      const positions = new Map(chat.message.map((message, i) => [message.chatId, i]))
      const tags = new Map(db.bookmarkTags?.map(tag => [tag.id, tag.name]))
      for (const bookmark of bookmarks) {
        if (bookmark.characterId !== card.chaId || bookmark.chatId !== chat.id) continue
        const index = positions.get(bookmark.messageId)
        if (index === undefined) continue
        const prefix = 'bookmarks.' + index
        info.push({ prefix, index, historyOffset: chat.message.length - 1 - index, name: bookmark.customName })
        const values = {
          name: bookmark.name,
          tags: bookmark.tagIds
            .map(id => tags.get(id))
            .filter(Boolean)
            .join(', '),
        }
        for (const [prop, value] of Object.entries(values)) {
          entries.set(prefix + '.' + prop, { owner: bookmark, prop, value, bookmark: { index, entry: bookmark } })
        }
      }
      break
    }
    case 'message_index':
    case 'history': {
      loadedRoom(chat)
      if (!history && section === 'history') throw new ToolError('Message access is disabled')
      const indexes = historyIndexes(chat, offset)
      for (const index of indexes) {
        const message = chat.message[index]
        const prefix = 'history.' + index
        info.push({
          prefix,
          index,
          role: message.role === 'user' || message.role === 'char' ? message.role : undefined,
          kind: message.kind === 'imageGeneration' ? message.kind : undefined,
          swipes: message.swipes?.length,
        })
        if (section === 'message_index') continue
        items?.set(prefix, { kind: 'message', snapshot: JSON.stringify(message) })
        if (message.kind === 'imageGeneration') {
          const ids = messageInlayIds(message)
          entries.set(prefix + '.inlayIds', { owner: message, prop: 'inlayIds', value: ids.join('\n') })
        } else {
          const source = { item: message, data: message.data, swipeId: message.swipeId }
          add(prefix, message, 'data', { message: source })
          const translation = history.translations.get(message)
          if (translation) {
            entries.set(prefix + '.translation', {
              owner: message,
              prop: 'translation',
              value: translation.text,
              message: { ...source, translationKey: translation.key },
            })
          }
        }
      }
      if (offset + indexes.length < chat.message.length) nextMessage = offset + indexes.length
      break
    }
    case 'memory_index':
    case 'memory': {
      loadedRoom(chat)
      if (!history && section === 'memory') throw new ToolError('Memory access is disabled')
      const positions = new Map(chat.message.map((message, i) => [message.chatId, i]))
      chat.hypaV3Data?.summaries.forEach((summary, i) => {
        const prefix = 'memory.' + i
        info.push({ prefix, messages: summary.chatMemos.map(id => positions.get(id)) })
        if (section === 'memory_index') return
        add(prefix, summary, 'text', { local: true })
        add(prefix, summary, 'isImportant', { local: true })
      })
      break
    }
    case 'chat': {
      loadedRoom(chat)
      add(section, chat, 'name', { local: true })
      add(section, chat, 'note', { local: true, text: true })
      add(section, chat, 'fmIndex', { local: true, fallback: -1, range: [-1, card.alternateGreetings.length - 1] })
      add(section, chat, 'firstMessageDisabled', { local: true, fallback: false })
      // Variable names are data, so they travel in info where Codex masking reaches them.
      for (const { prefix, name, key } of chatVariables(chat)) {
        info.push({ prefix, name, type: typeof chat.scriptstate[key] })
        add(prefix, chat.scriptstate, key, { local: true, decimal: true, mask: 'opaque' }, 'value')
        items?.set(prefix, { kind: 'variable', item: chat.scriptstate[key], name: key })
      }
      break
    }
    case 'modules':
      getEnabledModules(db, card, chat).forEach((module, i) => {
        const prefix = 'modules.' + i
        info.push({ prefix, binding: 'bindings.module.' + db.modules.indexOf(module) })
        for (const key of ['name', 'description', 'namespace', 'backgroundEmbedding', 'customModuleToggle'] as const) {
          add(prefix, module, key, { text: true, mask: key === 'backgroundEmbedding' ? maskHtml : undefined })
        }
      })
      break
    case 'persona': {
      const bound = getChatBoundPersona(db, chat)
      db.personas?.forEach((persona, i) => {
        const prefix = 'persona.' + i
        const selected = i === db.selectedPersona
        info.push({ prefix, selected, bound: persona === bound })
        items?.set(prefix, { kind: 'persona', item: persona, index: i })
        if (selected) {
          // The database holds its live copy, but a room bound to it reads the stored one, so both are written.
          const live = (key: 'username' | 'personaPrompt' | 'userNote', prop: keyof RisuPersona, name: string) => {
            const mask = prop === 'name' ? 'visible' : undefined
            add(prefix, db, key, { text: true, mask, owner: persona, prop }, name)
            const field = entries.get(prefix + '.' + name)
            const { set } = field
            field.set = value => {
              set(value)
              Object.assign(persona, { [prop]: value })
            }
          }
          live('username', 'name', 'name')
          live('personaPrompt', 'personaPrompt', 'prompt')
          live('userNote', 'note', 'note')
        } else {
          add(prefix, persona, 'name', { mask: 'visible' })
          add(prefix, persona, 'personaPrompt', {}, 'prompt')
          add(prefix, persona, 'note', { text: true })
        }
      })
      break
    }
    case 'assets':
      for (const [prefix, { name, ext, index }] of listAssets(db, card, chat)) {
        info.push({ prefix, name, ext })
        if (index === undefined) continue
        const item = card.additionalAssets[index]
        add(prefix, item, 0, { assetPath: item[1] }, 'name')
        items?.set(prefix, { kind: 'asset', item, index, snapshot: contents(item) })
      }
      break
    case 'settings':
      for (const setting of settings?.() ?? []) {
        const key = 'settings.' + setting.id
        info.push({ prefix: key, ...setting.info })
        entries.set(key, {
          ...setting,
          prop: setting.id,
          mask: setting.id === 'promptPreset.name' ? 'visible' : undefined,
        })
      }
      break
    case 'profile':
      if (card.loreSettings) {
        add('profile.lore', card.loreSettings, 'tokenBudget', { range: [0, 4096] })
        add('profile.lore', card.loreSettings, 'scanDepth', { range: [0, 20] })
        add('profile.lore', card.loreSettings, 'recursiveScanning')
        add('profile.lore', card.loreSettings, 'fullWordMatching', { fallback: false })
      }
      add(section, card, 'name', { text: true, mask: 'visible' })
      add(section, card, 'nickname', { text: true, mask: 'visible' })
      for (const key of [
        'desc',
        'personality',
        'scenario',
        'firstMessage',
        'systemPrompt',
        'postHistoryInstructions',
        'replaceGlobalNote',
        'backgroundHTML',
        'backgroundCSS',
        'additionalText',
        'creatorNotes',
        'exampleMessage',
        'translatorNote',
        'customModuleToggle',
      ] as const) {
        const mask =
          key === 'backgroundCSS' ? maskCss : key === 'backgroundHTML' || key === 'firstMessage' ? maskHtml : undefined
        add(section, card, key, { text: true, mask })
      }
      add(section, card, 'defaultVariables', { text: true, mask: maskDefaultVariables })
      card.alternateGreetings?.forEach((text, i) => {
        const place = placeText(card.alternateGreetings, i)
        add('profile.alternateGreetings', card.alternateGreetings, i, { place, mask: maskHtml })
        items?.set('profile.alternateGreetings.' + i, {
          kind: 'greeting',
          item: text,
          index: i,
          place,
        })
      })
      if (card.depth_prompt) add('profile.depth', card.depth_prompt, 'prompt')
      break
    case 'prompt': {
      const bound = getChatBoundPromptPreset(db, chat)
      readOnlyName(section, bound ?? db.botPresets.find(item => item.id === db.activePromptPresetId))
      const preset = bound && bound.id !== db.activePromptPresetId ? bound : db
      const presetId = preset === db ? db.activePromptPresetId : bound.id
      for (const key of ['mainPrompt', 'globalNote', 'jailbreak'] as const) {
        add(section, preset, key, { preset: preset === db ? db.activePromptPresetId : undefined })
      }
      if (!preset.promptTemplate?.length) info.push({ order: preset.formatingOrder })
      preset.promptTemplate?.forEach((item, i) => {
        const prefix = 'prompt.' + i
        info.push({
          prefix,
          type: item.type,
          role: 'role' in item ? item.role : undefined,
          range: item.type === 'chat' ? [item.rangeStart, item.rangeEnd] : undefined,
        })
        if ('text' in item) add(prefix, item, 'text', { preset: presetId })
        if ('innerFormat' in item) add(prefix, item, 'innerFormat', { preset: presetId })
        if ('defaultText' in item) add(prefix, item, 'defaultText', { preset: presetId })
      })
      break
    }
    case 'lorebook':
    case 'lua':
    case 'cbs': {
      const modules = getEnabledModules(db, card, chat)
      if (section === 'lorebook') {
        for (const [source, list] of Object.entries(loreGroups(ctx, modules))) {
          list?.forEach((entry, i) => {
            const prefix = 'lorebook.' + source + '.' + i
            info.push({ prefix, mode: entry.mode === 'normal' ? undefined : entry.mode, role: entry.role })
            if (source !== 'module') {
              items?.set(prefix, { kind: source === 'card' ? 'lorebook' : 'local_lorebook', item: entry, index: i })
            }
            const local = source === 'local'
            add(prefix, entry, 'comment', { local, mask: 'opaque' })
            add(prefix, entry, 'key', { local, mask: maskLoreKeys })
            add(prefix, entry, 'secondkey', { local, mask: maskLoreKeys })
            for (const key of ['content', 'alwaysActive', 'selective', 'useRegex', 'insertorder'] as const) {
              add(prefix, entry, key, { local })
            }
            add(prefix, entry, 'activationPercent', { local, range: [0, 100] })
          })
        }
        break
      }
      if (section === 'cbs') {
        for (const [source, rows] of Object.entries(regexGroups(ctx, modules))) {
          for (const { index, script, type, sync, setTypes } of rows) {
            const prefix = 'cbs.' + source + '.' + index
            const known = knownRegexType(type)
            info.push({ prefix, type: known ? type : undefined })
            if (source === 'card') items?.set(prefix, { kind: 'regex', item: { ...script, type }, index })
            const shared = { preset: source === 'preset' ? db.activePromptPresetId : undefined, onSet: sync }
            add(prefix, script, 'comment', { ...shared, text: true })
            add(prefix, script, 'flag', { ...shared, text: true, mask: maskFlags })
            add(prefix, script, 'ableFlag', { ...shared, fallback: false })
            add(prefix, script, 'in', { ...shared, mask: maskPattern })
            add(prefix, script, 'out', { ...shared, mask: maskHtml })
            entries.set(prefix + '.type', {
              owner: script,
              prop: 'type',
              value: type,
              preset: shared.preset,
              mask: known ? 'visible' : undefined,
              parse: parseRegexType,
              set: next => setTypes(String(next).split(',')),
            })
          }
        }
      }
      const triggers = { card: card.triggerscript, module: modules.flatMap(m => m.trigger ?? []) }
      for (const [source, list] of Object.entries(triggers)) {
        list?.forEach((trigger, i) => {
          // Regex scripts already own cbs.<source>.<n>.
          const prefix = (section === 'cbs' ? 'cbs.trigger.' : 'lua.') + source + '.' + i
          if (source === 'card') items?.set(prefix, { kind: 'trigger', item: trigger, index: i })
          if (section === 'cbs') {
            info.push({
              prefix,
              name: trigger.comment || undefined,
              type: trigger.type,
              conditions: trigger.conditions?.map(c => c.type),
              effects: trigger.effect.map(e => e.type),
            })
          }
          trigger.effect.forEach((effect, j) => {
            if (section === 'lua' && effect.type === 'triggerlua') {
              info.push({ prefix: prefix + '.' + j, name: trigger.comment || undefined, type: trigger.type })
              add(prefix + '.' + j, effect, 'code', { mask: maskLua })
            }
            if (section === 'cbs' && 'value' in effect && typeof effect.value === 'string') {
              add(prefix + '.' + j, effect, 'value')
            }
          })
        })
      }
      break
    }
    default:
      throw new ToolError('Unknown section')
  }
  return { entries, info, nextMessage }
}

function listAssets(db: Database, card: character, chat?: Chat) {
  const assets = new Map<string, { name: string; path: string; ext: string; index?: number }>()
  if (card.image) assets.set('assets.icon', { name: card.name, path: card.image, ext: '' })
  card.additionalAssets?.forEach(([name, path, ext], index) =>
    assets.set('assets.card.' + index, { name, path, ext, index }),
  )
  getEnabledModules(db, card, chat)
    .flatMap(m => m.assets ?? [])
    .forEach(([name, path, ext], i) => assets.set('assets.module.' + i, { name, path, ext }))
  return assets
}

export function assetPath({ db, card, chat }: Context, target: string) {
  const asset = listAssets(db, card, chat).get(target)
  if (!asset) throw new ToolError('Read assets first and use an exact prefix')
  return asset.path
}
