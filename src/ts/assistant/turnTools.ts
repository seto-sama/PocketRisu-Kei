import {
  activeLoreTool,
  addTool,
  docsTool,
  imageTagTool,
  imageTool,
  importChatTool,
  messageActionTool,
  previewTool,
  searchTool,
  structureTool,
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
import { importRoom } from './creation'
import { readDocs } from './docs'
import { createInspector, searchQuery } from './inspect'
import { messageAction } from './messageActions'
import { pending } from './proposals'
import { loadedRoom } from './room'
import { maskCbs, restoreFor, type MaskSession } from './structureMask'
import { ToolError } from './toolError'
import type { Context } from './types'

type Runtime = typeof import('./runtimeTools')

// The tools of one turn, bound to the card and room that were open when it was asked.
export async function createTurnTools({
  card,
  chat,
  reply,
  session,
  question,
  signal,
  historyAllowed,
}: {
  card: character
  chat: Chat | undefined
  reply: Turn
  // Set for Codex, which only sees masked data.
  session: MaskSession | null
  question: string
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
  let roomIds: string[] = []
  const onRead = (section: string) => {
    if (section === 'rooms') roomIds = card.chats.map(room => room.id)
    reply.reads.push(section)
  }
  const inspector = createInspector(session, context, onRead, reply.proposals, markChatWorkingCopyDirty, question)
  let tagBundles: ImageTagBundle[] | undefined
  const getBundles = () => {
    const { db, card } = context()
    if (chat !== getCurrentChat()) throw new ToolError('Room changed')
    return (tagBundles ??= listImageTagBundles(db, card))
  }

  async function searchTags(args: unknown) {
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

  function requestImage(args: unknown) {
    const resolve = session
      ? restoreFor(session)
      : (text: string) => (text.includes('###') ? expandImageTagBundles(text, getBundles()).prompt : text)
    return proposeImage(args, resolve, getDatabase(), image => reply.images.push(image))
  }

  function offerAction(args: unknown) {
    reply.actions.push(messageAction(context(), args))
    return 'Button offered. The user must open it and start any processing. No message text or result is returned.'
  }

  async function importChat(args: unknown) {
    reply.proposals.push(await importRoom(context, roomIds, args, markChatWorkingCopyDirty))
    return pending
  }

  function lookUpDocs(args: unknown) {
    const { topic, query } = (args ?? {}) as Record<string, unknown>
    if (typeof topic !== 'string' || typeof query !== 'string') throw new ToolError('Invalid tool arguments')
    onRead('docs ' + topic)
    return readDocs(topic, query)
  }

  function preview(args: unknown) {
    const { text, find, replace, flags } = (args ?? {}) as Record<string, unknown>
    if (
      typeof text !== 'string' ||
      typeof find !== 'string' ||
      typeof replace !== 'string' ||
      typeof flags !== 'string'
    ) {
      throw new ToolError('Invalid tool arguments')
    }
    // Keep placeholders intact. Even a numeric CBS result could otherwise reveal hidden text.
    const { card } = context()
    return runtime.previewText(session ? null : card, { text, find, replace, flags })
  }

  // Loads what the inspector reads synchronously.
  async function readStructure(args: unknown) {
    const { section, offset = 0 } = (args ?? {}) as { section?: unknown; offset?: unknown }
    if (section === 'bookmarks') await ensureBookmarkCatalog()
    const ctx = context()
    if (section === 'cache' && typeof offset === 'number') {
      const { cacheReport } = await import('./cache')
      const report = await cacheReport(ctx, offset)
      if (context().chat !== ctx.chat) throw new ToolError('Room changed')
      onRead(section)
      return JSON.stringify(report)
    }
    if (section === 'history' && typeof offset === 'number' && ctx.history) await translations.load(ctx, offset)
    return inspector(structureTool.name, args)
  }

  const handlers = new Map<string, (args: unknown) => string | Promise<string>>([
    [imageTagTool.name, searchTags],
    [imageTool.name, requestImage],
    [messageActionTool.name, offerAction],
    [importChatTool.name, importChat],
    [docsTool.name, lookUpDocs],
    [previewTool.name, preview],
    [activeLoreTool.name, () => activeLore(runtime, context(), session)],
    [structureTool.name, readStructure],
    [
      addTool.name,
      async args => {
        if ((args as { kind?: string })?.kind === 'bookmark') await ensureBookmarkCatalog()
        return inspector(addTool.name, args)
      },
    ],
    [
      searchTool.name,
      async args => {
        await ensureBookmarkCatalog().catch(() => undefined)
        return inspector(searchTool.name, args)
      },
    ],
  ])

  async function execute(name: string, args: unknown) {
    signal.throwIfAborted()
    try {
      const handler = handlers.get(name)
      return handler ? await handler(args) : inspector(name, args)
    } catch (error) {
      const message =
        error instanceof Error && (!session || error instanceof ToolError)
          ? error.message
          : 'Tool failed while processing local data'
      return JSON.stringify({ error: message })
    }
  }

  // Images are only offered to API presets.
  async function executeWithImages(name: string, args: unknown) {
    if (name !== viewAssetTool.name && name !== viewInlayTool.name) return execute(name, args)
    signal.throwIfAborted()
    try {
      const load = name === viewAssetTool.name ? loadAssetImage : loadInlayImage
      const { target, text, image } = await load(context(), args)
      onRead(target)
      return { text, images: [image] }
    } catch (error) {
      return JSON.stringify({ error: error instanceof Error ? error.message : 'Image unavailable' })
    }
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
  args: unknown,
  resolve: (text: string) => string,
  db: Database,
  add: (image: ImageRequest) => void,
) {
  const {
    prompt,
    negative_prompt: negative,
    orientation,
    style,
    references: names,
  } = (args ?? {}) as Record<string, unknown>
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
  return `Pending user review${chosen ? ` with style preset ${chosen.name}` : ''}. The user starts generation; do not say an image was generated.`
}
