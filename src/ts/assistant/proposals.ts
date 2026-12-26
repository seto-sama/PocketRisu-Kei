import type { BookmarkCatalogEntry } from '../bookmarks/bookmarkTypes'
import type { Message } from '../storage/database.svelte'
import { contents } from './creation'
import type { Item } from './itemProposals'
import type { MaskSession } from './structureMask'
import { ToolError } from './toolError'
import type { Context, Field, Proposal, Scalar } from './types'

export const pending = 'Pending user review. Do not say this was applied.'

// What the model has read this turn. Proposals can only target what is recorded here.
export type Reviewed = {
  fields: Map<string, { field: Field; offset: number; shown: Scalar }>
  items: Map<string, Item>
  messageIds: Map<number, string>
  summaries?: string
}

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
  const messageId = reviewed?.messageId ?? (typeof index === 'number' && env.reviewed.messageIds.get(index))
  if (!messageId || !name) throw new ToolError('Read message_index first and provide an index and name')
  const { chat, card } = context()
  if (!chat?.id) throw new ToolError('Open a loaded room')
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
