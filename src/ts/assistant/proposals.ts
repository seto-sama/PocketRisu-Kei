import type { BookmarkCatalogEntry } from '../bookmarks/bookmarkTypes'
import type { Message } from '../storage/database.svelte'
import { contents } from './creation'
import type { Item } from './itemProposals'
import type { MaskSession } from './structureMask'
import { loadedRoom } from './room'
import { ToolError } from './toolError'
import type { Context, Field, Proposal } from './types'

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
  propose: (change: Omit<Proposal, 'status'>) => Proposal
  // Either half can arrive first, including in a batch of parallel tool calls.
  messageEdits: Map<Message, { data: string; swipeId?: number; isTranslation: boolean; proposal: Proposal }>
}

export function proposeBookmark(env: ProposalEnv, index: unknown, name: string, reviewed?: BookmarkCatalogEntry) {
  const { context, propose } = env
  const { card } = context()
  const chat = loadedRoom(context().chat)
  const messageId = reviewed?.messageId ?? (typeof index === 'number' && chat.message[index]?.chatId)
  if (!messageId || !name) throw new ToolError('Provide a message number from message_index and a name')
  if (!reviewed && env.reviewed.messageIds.get(index) !== messageId) {
    throw new ToolError('Message numbers are unread or have changed. Read message_index again')
  }
  const target = { characterId: card.chaId, chatId: chat.id, messageId }
  const current = () =>
    context().bookmarks.find(
      entry => entry.chatId === chat.id && entry.characterId === card.chaId && entry.messageId === messageId,
    )
  const matches = () =>
    context().chat === chat && !chat.isStreaming && chat.message[Number(index)]?.chatId === messageId
  const before = reviewed ?? current()
  if (before?.name === name) return 'Unchanged'
  propose({
    kind: before ? 'edit' : 'add',
    target: 'bookmarks.' + index + '.name',
    before: before?.name ?? '',
    after: name,
    async apply() {
      const { createBookmark, deleteBookmark, renameBookmark } = await import('../bookmarks/bookmarkService.svelte')
      if (!matches() || contents(current()) !== contents(before)) return null
      if (before) await renameBookmark(target, name)
      else await createBookmark(target, name)
      return async () => {
        const saved = current()
        if (!matches() || saved?.customName !== name) return false
        if (before) await renameBookmark(target, before.customName ?? '')
        else {
          if (saved.tagIds.length) return false
          await deleteBookmark(target)
        }
        return true
      }
    },
  })
  return pending
}
