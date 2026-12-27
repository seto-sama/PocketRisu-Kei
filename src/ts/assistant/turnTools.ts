import {
  activeLoreTool,
  docsTool,
  domTool,
  imageTagTool,
  imageTool,
  importChatTool,
  messageActionTool,
  previewTool,
  searchTool,
  listTool,
  viewAssetTool,
  viewInlayTool,
} from '../../../shared/assistantTool.mjs'
import { bookmarkState, ensureBookmarkCatalog } from '../bookmarks/bookmarkService.svelte'
import { deleteMessages, editMessageWithUndo } from '../chatUndo'
import { createEntityId } from '../id'
import { fetchImageTags } from '../imageGeneration/imageTags'
import { listImageStylePresets } from '../imageGeneration/stylePresets'
import {
  expandImageTagBundles,
  isImageTagBundleQuery,
  listImageTagBundles,
  searchImageTagBundles,
  type ImageTagBundle,
} from '../imageGeneration/tagBundles'
import { getChatPage } from '../storage/chatSelection.svelte'
import { markChatWorkingCopyDirty } from '../storage/chatWorkingCopy'
import {
  changeToPreset,
  getCurrentCharacter,
  getCurrentChat,
  getDatabase,
  getToggleTemplate,
  type character,
  type Chat,
  type Database,
} from '../storage/database.svelte'
import { loadAssetImage, loadInlayImage } from './assetImage'
import type { ImageRequest, Turn } from './assistantClient.svelte'
import { importRoom, itemObject } from './creation'
import { readDocs } from './docs'
import { historyIndexes } from './fields'
import { createInspector, searchQuery } from './inspect'
import { messageAction } from './messageActions'
import { pending, type Reviewed } from './proposals'
import { isLoaded, loadedRoom } from './room'
import { readDom } from './screen'
import { maskCbs, restoreFor, type MaskSession } from './structureMask'
import { ToolError } from './toolError'
import type { Context, ToolArgs } from './types'

type Runtime = typeof import('./runtimeTools')

// The tools of one turn, bound to the card and room that were open when it was asked.
export async function createTurnTools({
  card,
  chat,
  reply,
  session,
  question,
  reviewed,
  signal,
  historyAllowed,
}: {
  card: character
  chat: Chat | undefined
  reply: Turn
  // Set for Codex, which only sees masked data.
  session: MaskSession | null
  question: string
  reviewed: Reviewed
  signal: AbortSignal
  historyAllowed: () => boolean
}) {
  const [{ listSettings }, runtime, { createMessageTranslations }] = await Promise.all([
    import('./settingsAccess'),
    import('./runtimeTools'),
    import('./messageTranslations'),
  ])
  const translations = session ? undefined : createMessageTranslations()
  // Card changes still apply from another room or card; room changes need their room selected on its card.
  const context = (): Context => {
    const db = getDatabase()
    const isOpen = card === getCurrentCharacter()
    if (!isOpen && !db.characters.includes(card)) throw new ToolError('The card no longer exists')
    const room = chat === (isOpen ? getCurrentChat() : card.chats[getChatPage(card)]) ? chat : undefined
    return {
      db,
      card,
      chat: room,
      bookmarks: bookmarkState.catalog.entries,
      // Retained undo callbacks run later, when another card may be open.
      activatePrompt: id => {
        if (card === getCurrentCharacter()) changeToPreset(id)
      },
      // Live toggle values belong to the open card.
      toggleTemplate: () => (isOpen ? getToggleTemplate(db, card, room) : ''),
      history:
        translations && historyAllowed()
          ? { edit: editMessageWithUndo, remove: deleteMessages, translations }
          : undefined,
      settings: () => listSettings(db),
      get assetExists() {
        return runtime.assetChecker(db, card, room)
      },
    }
  }
  const onRead = (section: string) => {
    reply.reads.push(section)
  }
  const { proposals } = reply
  const inspector = createInspector(session, context, onRead, proposals, markChatWorkingCopyDirty, question, reviewed)
  let tagBundles: ImageTagBundle[] | undefined
  const getBundles = () => {
    const { db, card } = context()
    if (chat !== getCurrentChat()) throw new ToolError('Room changed')
    return (tagBundles ??= listImageTagBundles(db, card))
  }

  async function searchTags(args: ToolArgs) {
    const query = searchQuery(args).trim()
    if (isImageTagBundleQuery(query)) {
      const bundles = searchImageTagBundles(query, getBundles())
      onRead('image tag bundles')
      // Masked sessions see bundle names only; their tags are filled in when the image is generated.
      return JSON.stringify(session || query === '###' ? bundles.map(bundle => bundle.name) : bundles)
    }
    const tags = await fetchImageTags(query, signal)
    onRead('image tags')
    return JSON.stringify(tags.map(tag => tag.name))
  }

  function requestImage(args: ToolArgs) {
    const resolve = session
      ? restoreFor(session)
      : (text: string) => (text.includes('###') ? expandImageTagBundles(text, getBundles()).prompt : text)
    return proposeImage(args, resolve, getDatabase(), image => reply.images.push(image))
  }

  function offerAction(args: ToolArgs) {
    reply.actions.push(messageAction(context(), args))
    return 'Button offered'
  }

  async function importChat(args: ToolArgs) {
    reply.proposals.push(await importRoom(context, reviewed.roomIds ?? [], args, markChatWorkingCopyDirty))
    return pending
  }

  function dom(args: ToolArgs) {
    if (session) throw new ToolError('Unknown Theseus tool')
    if (card !== getCurrentCharacter() || chat !== getCurrentChat()) throw new ToolError('Room changed')
    const result = readDom(args)
    onRead('dom')
    return result
  }

  function lookUpDocs({ topic, query }: ToolArgs) {
    if (typeof topic !== 'string' || typeof query !== 'string') throw new ToolError('Invalid tool arguments')
    onRead('docs ' + topic)
    return readDocs(topic, query)
  }

  function preview(args: ToolArgs) {
    const { text, find, replace, flags } = args as Record<string, string>
    if ([text, find, replace, flags].some(value => typeof value !== 'string')) {
      throw new ToolError('Invalid tool arguments')
    }
    // Keep placeholders intact. Even a numeric CBS result could otherwise reveal hidden text.
    const { card } = context()
    return runtime.previewText(session ? null : card, { text, find, replace, flags })
  }

  async function reportCache(offset: number) {
    const ctx = context()
    const { cacheReport } = await import('./cache')
    const report = await cacheReport(ctx, offset)
    if (context().chat !== ctx.chat) throw new ToolError('Room changed')
    onRead('cache')
    return JSON.stringify(report)
  }

  async function inspect(name: string, args: ToolArgs) {
    const { section, offset = 0, keys, target, kind } = args
    if (name === listTool.name && section === 'cache' && typeof offset === 'number') return reportCache(offset)
    const wanted = [section, target, kind, ...(Array.isArray(keys) ? keys : [])].map(String)
    if (name === searchTool.name) await ensureBookmarkCatalog().catch(() => undefined)
    else if (wanted.some(key => /^bookmarks?\b/.test(key))) await ensureBookmarkCatalog()
    const ctx = context()
    if (ctx.history && isLoaded(ctx.chat)) {
      const indexes = wanted.flatMap(key => /^history\.(\d+)/.exec(key)?.[1] ?? []).map(Number)
      if (section === 'history' && typeof offset === 'number') indexes.push(...historyIndexes(ctx.chat, offset))
      if (indexes.length) await ctx.history.translations.load(ctx, indexes)
    }
    return inspector(name, args)
  }

  const handlers = new Map<string, (args: ToolArgs) => string | Promise<string>>([
    [imageTagTool.name, searchTags],
    [imageTool.name, requestImage],
    [messageActionTool.name, offerAction],
    [importChatTool.name, importChat],
    [docsTool.name, lookUpDocs],
    [previewTool.name, preview],
    [activeLoreTool.name, () => activeLore(runtime, context(), session)],
    [domTool.name, dom],
  ])

  async function attempt<T>(args: unknown, run: (args: ToolArgs) => T | Promise<T>) {
    signal.throwIfAborted()
    try {
      // Providers may leave out empty arguments.
      return await run(itemObject(args ?? {}))
    } catch (error) {
      const message =
        error instanceof Error && (!session || error instanceof ToolError)
          ? error.message
          : 'Tool failed while processing local data'
      return JSON.stringify({ error: message })
    }
  }

  const execute = (name: string, args: unknown) =>
    attempt(args, input => handlers.get(name)?.(input) ?? inspect(name, input))

  // Images are only offered to API presets.
  async function executeWithImages(name: string, args: unknown) {
    if (name !== viewAssetTool.name && name !== viewInlayTool.name) return execute(name, args)
    return attempt(args, async input => {
      const load = name === viewAssetTool.name ? loadAssetImage : loadInlayImage
      const { target, text, image } = await load(context(), input)
      onRead(target)
      return { text, images: [image] }
    })
  }

  return { execute, executeWithImages }
}

async function activeLore(tools: Runtime, ctx: Context, session: MaskSession | null) {
  const mask = (text: string) => (session ? maskCbs(session, text) : text)
  const label = (text: string) => (session ? session.name(text) : text)
  const actives = await tools.activeLorebook(ctx.card, loadedRoom(ctx.chat))
  return JSON.stringify(
    actives.map(lore => ({
      ...lore,
      source: label(lore.source),
      prompt: mask(lore.prompt),
      // Custom positions and inject targets name prompt parts or entries the user wrote.
      position: lore.position.startsWith('pt_') ? 'pt_' + label(lore.position.slice(3)) : lore.position,
      inject: lore.inject && { ...lore.inject, location: label(lore.inject.location) },
      matches: lore.matches?.map(label),
    })),
  )
}

function proposeImage(
  { prompt, negative_prompt: negative, orientation, style, references: names }: ToolArgs,
  resolve: (text: string) => string,
  db: Database,
  add: (image: ImageRequest) => void,
) {
  if (typeof prompt !== 'string' || !prompt.trim() || typeof negative !== 'string') {
    throw new ToolError('Invalid image request')
  }
  // API providers may not enforce the strict schema, so a missing style keeps the selection.
  const name = typeof style === 'string' ? style.trim() : ''
  const styles = listImageStylePresets(db)
  const chosen = name
    ? styles.find(preset => preset.name === name)
    : styles.find(preset => preset.id === db.imageStylePresetId)
  if (name && !chosen) throw new ToolError('Unknown style preset; use a name from presets style')
  const references = [...new Set(Array.isArray(names) ? names : [])].map(item => {
    const preset = db.imageReferencePresets.find(({ name }) => name === item)
    if (!preset) throw new ToolError('Unknown reference preset; use names from presets reference')
    return preset
  })
  if (references.some(preset => preset.mode !== references[0].mode)) {
    throw new ToolError('Vibe transfer and character reference presets cannot be combined')
  }
  add({
    prompt: resolve(prompt),
    negative: resolve(negative),
    orientation: orientation === 'portrait' || orientation === 'landscape' ? orientation : undefined,
    style: chosen && { moduleId: chosen.moduleId, lorebookIndex: chosen.lorebookIndex, name: chosen.name },
    references: references.length ? references.map(({ id, name }) => ({ id, name })) : undefined,
    messageId: createEntityId(),
    status: 'pending',
  })
  return `Pending user review${chosen ? ` with style preset ${chosen.name}` : ''}`
}
