import type { BookmarkCatalogEntry } from '../bookmarks/bookmarkTypes'
import { hashText } from '../hash'
import type { Message } from '../storage/database.svelte'
import { contents } from './creation'
import type { MessageChange } from './fieldProposals'
import type { Item } from './itemProposals'
import type { MaskSession } from './structureMask'
import { isBusy, loadedRoom } from './room'
import { ToolError } from './toolError'
import type { Context, Field, Proposal, Revert } from './types'

export const pending = 'Pending user review'

// What the model last saw under each key, kept for the whole session.
export type Reviewed = {
  fields: Map<string, Field>
  items: Map<string, Item>
  // By message number.
  messageIds: Map<unknown, string>
  summaries?: string
  roomIds?: string[]
}
export const newReviewed = (): Reviewed => ({ fields: new Map(), items: new Map(), messageIds: new Map() })

export type ProposalEnv = {
  session: MaskSession | null
  context: () => Context
  dirty: (characterId: string, chatId: string) => void
  reviewed: Reviewed
  // Turns placeholders in model-written text back into the original.
  restore: (text: string) => string
  // Returns the reactive entry so a second edit can update the displayed proposal.
  propose: (change: Omit<Proposal, 'status' | 'at'>) => Proposal
  // Either half can arrive first, including in a batch of parallel tool calls.
  messageEdits: Map<Message, { change: MessageChange; proposal: Proposal }>
}

// A change is plain data, so that it can be saved with the conversation and bound to the app again after a reload.
export type ChangeEnv = Pick<ProposalEnv, 'context' | 'dirty'>
export type Binding<T> = {
  data: () => T
  apply: () => Promise<Revert | null>
  revert: Revert
  locate?: () => void
}
export const bind = <T>(
  change: T,
  apply: Revert,
  revert: Revert,
  locate?: () => void,
  data = () => change,
): Binding<T> => ({ data, apply: async () => ((await apply()) ? revert : null), revert, locate })

export function hashOf(value: unknown) {
  const text = contents(value) ?? ''
  return text.length.toString(36) + '-' + hashText(text)
}

export function proposeBookmark(env: ProposalEnv, index: unknown, name: string, reviewed?: BookmarkCatalogEntry) {
  const { context, propose } = env
  const chat = loadedRoom(context().chat)
  const messageId = reviewed?.messageId ?? (typeof index === 'number' && chat.message[index]?.chatId)
  if (!messageId || !name) throw new ToolError('Provide a message number from message_index and a name')
  if (!reviewed && env.reviewed.messageIds.get(index) !== messageId) {
    throw new ToolError('Message numbers are unread or have changed. Read message_index again')
  }
  const before = reviewed ?? findBookmark(context(), messageId)
  if (before?.name === name) return 'Unchanged'
  propose({
    kind: before ? 'edit' : 'add',
    target: 'bookmarks.' + index + '.name',
    before: before?.name ?? '',
    after: name,
    ...bindBookmark(env, {
      type: 'bookmark',
      messageId,
      name,
      previous: before && { customName: before.customName ?? '', hash: hashOf(before) },
    }),
  })
  return pending
}

const findBookmark = ({ bookmarks, card, chat }: Context, messageId: string) =>
  bookmarks.find(entry => entry.chatId === chat.id && entry.characterId === card.chaId && entry.messageId === messageId)

type BookmarkChange = {
  type: 'bookmark'
  messageId: string
  name: string
  // Set when the message already had a bookmark.
  previous?: { customName: string; hash: string }
}

export function bindBookmark({ context }: ChangeEnv, change: BookmarkChange) {
  const { messageId, name, previous } = change
  async function open() {
    const service = await import('../bookmarks/bookmarkService.svelte')
    await service.ensureBookmarkCatalog()
    const ctx = context()
    const { chat, card } = ctx
    if (isBusy(chat) || !chat.message.some(message => message.chatId === messageId)) return null
    const target = { characterId: card.chaId, chatId: chat.id, messageId }
    return { ...service, target, saved: findBookmark(ctx, messageId) }
  }
  return bind(
    change,
    async () => {
      const room = await open()
      if (!room || (previous ? hashOf(room.saved) !== previous.hash : room.saved)) return false
      await (previous ? room.renameBookmark : room.createBookmark)(room.target, name)
      return true
    },
    async () => {
      const room = await open()
      if (room?.saved?.customName !== name) return false
      if (previous) await room.renameBookmark(room.target, previous.customName)
      else {
        if (room.saved.tagIds.length) return false
        await room.deleteBookmark(room.target)
      }
      return true
    },
  )
}
