import type { BookmarkCatalogEntry } from '../bookmarks/bookmarkTypes'
import type { deleteMessages, editMessageWithUndo } from '../chatUndo'
import type { character, Chat, Database, Message } from '../storage/database.svelte'
import type { BindingChoice } from './bindings'
import type { Change } from './changes'
import type { Target } from './context'
import type { MaskSession } from './structureMask'
import type { TextPlace } from './textPlace'

export type Scalar = string | number | boolean
// What a model passed to a tool. Its fields can be anything, as API providers may not enforce the schema.
export type ToolArgs = Record<string, unknown>
export type SettingField = {
  id: string
  info: Record<string, unknown>
  owner: object
  preset?: string
  value: Scalar
  range?: [number, number]
  decimal?: boolean
  // Stored when a setting that can be switched off is off.
  disabledValue?: number
  choices?: string[]
  set: (value: Scalar) => void
}
export type LinkedTranslation = { key: string; replaced: string | null }
// Cached LLM translations of room messages: listed while loaded, written back on approval.
export type MessageTranslations = {
  // Loads the messages a tool is about to read.
  load: (ctx: Context, indexes: number[]) => Promise<void>
  get: (message: Message) => { key: string; text: string } | undefined
  set: (key: string, expected: string, text: string) => Promise<boolean>
  // Caches a translation for the text a message will have after an edit, and returns what unlink puts back.
  link: (ctx: Context, message: Message, data: string, text: string) => Promise<LinkedTranslation>
  unlink: (linked: LinkedTranslation, text: string) => Promise<void>
}
export type Context = {
  db: Database
  card: character
  chat?: Chat
  bookmarks?: BookmarkCatalogEntry[]
  activatePrompt?: (id: string) => void
  toggleTemplate?: () => string
  history?: { edit: typeof editMessageWithUndo; remove: typeof deleteMessages; translations: MessageTranslations }
  // The settings screens' rows, built outside so this module stays free of UI code.
  settings?: () => SettingField[]
  // Whether the chat would resolve an asset name, fuzzy matching included.
  assetExists?: (name: string) => boolean
}
export type MessageField = { item: Message; data: string; swipeId?: number; translationKey?: string }
export type Field = {
  // Owner plus property name identify a field; values alone may repeat.
  owner: object
  prop: string
  value: Scalar
  mask?: 'visible' | 'opaque' | ((session: MaskSession, value: string) => string)
  range?: [number, number]
  decimal?: boolean
  disabledValue?: number
  choices?: string[]
  // Checks a new value and puts it in the form it is read in.
  parse?: (value: string) => string
  binding?: BindingChoice[]
  // Set for texts in a plain list, whose owner is the list itself.
  place?: TextPlace
  // The preset the value belongs to, where its owner alone does not tell.
  preset?: string
  afterUndo?: (applied: Scalar) => void
  bookmark?: { index: number; entry: BookmarkCatalogEntry }
  message?: MessageField
  assetPath?: string
  local?: boolean
  set?: (value: Scalar) => void
}
export type Revert = () => boolean | Promise<boolean>

export type Proposal = {
  kind: 'edit' | 'add' | 'remove'
  target: string
  before: string
  after: string
  swipeCount?: number
  translation?: { before: string; after: string }
  status: 'pending' | 'applied' | 'stale' | 'reverted'
  // The card and room it was proposed for, and which of them it changes. Others change shared data.
  at?: Target & { scope?: 'card' | 'room' }
  // The change as saved. While the session is in use, data gives the current one, which this reactive copy may miss.
  change?: Change
  data?: () => Change
  // Finds the target of a loaded change, while its contents are still as they were saved.
  locate?: () => void
  // Returns how to undo the change, or null when it can no longer apply.
  apply?: () => Promise<Revert | null>
  revert?: Revert
  // Set when an undo was refused because the target changed since.
  error?: boolean
}
