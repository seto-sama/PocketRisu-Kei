import { ToolError } from './toolError'
import { getChatBoundPersona, getChatBoundPromptPreset } from '../chatBindingState'
import { listImageStylePresets } from '../imageGeneration/stylePresets'
import { getEnabledModules } from '../process/moduleSelection'
import type { character, Chat, Database, Message, RisuPersona } from '../storage/database.svelte'
import { getInlayIds } from '../util/inlayTokens'
import { parseToggleSyntax } from '../util/toggleSyntax'
import { listBindings } from './bindings'
import { contents, regexTypes } from './creation'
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

export function regexGroups({ db, card }: Context, modules: Database['modules']) {
  return { preset: db.presetRegex, card: card.customscript, module: modules.flatMap(m => m.regex ?? []) }
}

// Only fields registered here can become edit targets. Never traverse a model-provided path.
export function fields(ctx: Context, section: string, offset: number, items?: Map<string, Item>) {
  const { db, card, chat, history, settings, bookmarks } = ctx
  const entries = new Map<string, Field>()
  const info: Record<string, unknown>[] = []
  function readOnlyName(prefix: string, owner: { name?: string }) {
    if (typeof owner?.name === 'string') {
      entries.set(prefix + '.name', { owner, prop: 'name', value: owner.name, visibleName: true })
    }
  }
  function add<T extends object>(
    prefix: string,
    owner: T,
    key: keyof T,
    options: Pick<
      Field,
      'lua' | 'visibleName' | 'range' | 'decimal' | 'message' | 'local' | 'assetPath' | 'choices' | 'place' | 'preset'
    > & {
      // Replaces the identity of a field that is stored away from the item it belongs to.
      owner?: object
      prop?: string
      text?: boolean
      fallback?: Scalar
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
      },
    })
  }
  let nextMessage: number | null = null
  switch (section) {
    case 'presets': {
      const groups = {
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
      for (const [kind, list] of Object.entries(groups)) {
        list?.forEach((preset, i) => readOnlyName('presets.' + kind + '.' + i, preset))
      }
      break
    }
    case 'bindings':
      listBindings(ctx, entries, info)
      break
    case 'toggles': {
      loadedRoom(chat)
      const saved = db.disableToggleBinding ? undefined : chat.savedToggleValues
      parseToggleSyntax(ctx.toggleTemplate()).forEach((toggle, index) => {
        if (toggle.type && !['text', 'textarea', 'select'].includes(toggle.type)) return
        const prefix = 'toggles.' + index
        const key = 'toggle_' + toggle.key
        const options = toggle.type === 'select' ? toggle.options : undefined
        const choices = options ? options.map((_, i) => String(i)) : toggle.type ? undefined : ['0', '1']
        info.push({ prefix, name: toggle.value, type: toggle.type ?? 'switch', options })
        add(prefix, db.globalChatVariables, key, { choices, fallback: choices ? '0' : '' }, 'live')
        if (saved && key in saved) add(prefix, saved, key, { choices, local: true }, 'saved')
      })
      break
    }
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
      const variables = chat.scriptstate ?? {}
      Object.keys(variables).forEach((name, i) => {
        const prefix = 'chat.var.' + i
        info.push({ prefix, name: name.replace(/^\$/, '') })
        add(prefix, variables, name, { local: true, decimal: true }, 'value')
        items?.set(prefix, { kind: 'variable', item: variables[name], name })
      })
      break
    }
    case 'modules':
      getEnabledModules(db, card, chat).forEach((module, i) => {
        const prefix = 'modules.' + i
        info.push({ prefix, binding: 'bindings.module.' + db.modules.indexOf(module) })
        for (const key of ['name', 'description', 'namespace', 'backgroundEmbedding', 'customModuleToggle'] as const) {
          add(prefix, module, key, { text: true })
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
            const visibleName = prop === 'name'
            add(prefix, db, key, { text: true, visibleName, owner: persona, prop }, name)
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
          add(prefix, persona, 'name', { visibleName: true })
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
        entries.set(key, { ...setting, prop: setting.id, visibleName: setting.id === 'promptPreset.name' })
      }
      break
    case 'profile':
      if (card.loreSettings) {
        add('profile.lore', card.loreSettings, 'tokenBudget', { range: [0, 4096] })
        add('profile.lore', card.loreSettings, 'scanDepth', { range: [0, 20] })
        add('profile.lore', card.loreSettings, 'recursiveScanning')
        add('profile.lore', card.loreSettings, 'fullWordMatching', { fallback: false })
      }
      add(section, card, 'name', { text: true, visibleName: true })
      add(section, card, 'nickname', { text: true, visibleName: true })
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
        'defaultVariables',
        'translatorNote',
        'customModuleToggle',
      ] as const) {
        add(section, card, key, { text: true })
      }
      card.alternateGreetings?.forEach((text, i) => {
        const place = placeText(card.alternateGreetings, i)
        add('profile.alternateGreetings', card.alternateGreetings, i, { place })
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
        if ('text' in item) add(prefix, item, 'text')
        if ('innerFormat' in item) add(prefix, item, 'innerFormat')
        if ('defaultText' in item) add(prefix, item, 'defaultText')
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
            info.push({ prefix, mode: entry.mode, role: entry.role })
            if (source !== 'module') {
              items?.set(prefix, { kind: source === 'card' ? 'lorebook' : 'local_lorebook', item: entry, index: i })
            }
            for (const key of [
              'comment',
              'key',
              'secondkey',
              'content',
              'alwaysActive',
              'selective',
              'useRegex',
              'insertorder',
              'activationPercent',
            ] as const) {
              add(prefix, entry, key, {
                local: source === 'local',
                range: key === 'activationPercent' ? [0, 100] : undefined,
              })
            }
          })
        }
        break
      }
      if (section === 'cbs') {
        for (const [source, list] of Object.entries(regexGroups(ctx, modules))) {
          list?.forEach((script, i) => {
            const prefix = 'cbs.' + source + '.' + i
            info.push({ prefix, type: regexTypes.includes(script.type) ? script.type : undefined })
            if (source === 'card') items?.set(prefix, { kind: 'regex', item: script, index: i })
            add(prefix, script, 'comment', { text: true })
            add(prefix, script, 'flag', { text: true })
            add(prefix, script, 'ableFlag', { fallback: false })
            add(prefix, script, 'type', { choices: regexTypes })
            add(prefix, script, 'in')
            add(prefix, script, 'out')
          })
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
              type: trigger.type,
              conditions: trigger.conditions?.map(c => c.type),
              effects: trigger.effect.map(e => e.type),
            })
          }
          trigger.effect.forEach((effect, j) => {
            if (section === 'lua' && effect.type === 'triggerlua') {
              info.push({ prefix: prefix + '.' + j, type: trigger.type })
              add(prefix + '.' + j, effect, 'code', { lua: true })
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
