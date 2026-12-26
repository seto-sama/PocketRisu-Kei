import { ToolError } from './toolError'
import { messageActionTool } from '../../../shared/assistantTool.mjs'
import { manualSummaryStart } from '../process/memory/manualSummary'
import type { Chat, Database } from '../storage/database.svelte'
import { itemObject } from './creation'
import { isBusy, loadedRoom } from './room'
import type { Context } from './types'

export function messageAction({ db, chat }: Context, args: unknown) {
  const { action, start, end } = itemObject(args)
  const actions = messageActionTool.parameters.properties.action.enum
  if (typeof action !== 'string' || !actions.includes(action)) throw new ToolError('Unknown message action')
  loadedRoom(chat)
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end >= chat.message.length
  ) {
    throw new ToolError('Use an inclusive range from message_index')
  }
  if (start !== end && !['summarize', 'translate', 'copy'].includes(action)) throw new ToolError('Use a single message')
  const unavailableReason = (db: Database) => {
    if (action === 'summarize') {
      if (!db.hypaV3 || !db.hypaV3Presets?.[db.hypaV3PresetId]) return 'Enable Hypa V3 and select a preset first'
      const first = manualSummaryStart(chat)
      if (start < first) return 'Already summarized. Manual selection starts at message ' + first
    }
    if (action === 'translate' && !db.translator) return 'Enable the translator first'
  }
  const error = unavailableReason(db)
  if (error) throw new ToolError(error)
  const ids = chat.message.slice(start, end + 1).map(message => message.chatId)
  if (ids.some(id => !id)) throw new ToolError('Message IDs unavailable')
  // Only the range and action survive serialization. Message identities stay in the local callback.
  return {
    action,
    start,
    end,
    matches: (current: Chat, db: Database) =>
      current === chat &&
      !isBusy(current) &&
      !unavailableReason(db) &&
      ids.every((id, i) => current.message[start + i]?.chatId === id),
  }
}
