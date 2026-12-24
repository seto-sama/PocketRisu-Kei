import { setImmediate } from 'node:timers/promises'
import { chatKey } from '../shared/chatShape.mjs'
import { findTranslations } from './translationSearch.js'

const HIT_LIMIT = 50
const CHAT_HIT_LIMIT = 10
const BEFORE_LENGTH = 24
const AFTER_LENGTH = 120
const BATCH_SIZE = 200

const oneLine = text => text.replace(/\s+/g, ' ')

function excerpt(text, pattern) {
  const match = pattern.exec(text)
  if (!match) return null
  const { index } = match
  const start = Math.max(0, index - BEFORE_LENGTH)
  const end = index + match[0].length
  return {
    before: (start > 0 ? '…' : '') + oneLine(text.slice(start, index)),
    match: oneLine(match[0]),
    after: oneLine(text.slice(end, end + AFTER_LENGTH)),
  }
}

// Imported chats can share a revision.
function searchableChats(appDataStore, characters) {
  const interactions = new Map(
    characters
      .filter(character => !character.trashTime)
      .flatMap(({ chaId, chats, lastInteraction }) =>
        chats.map(chat => [chatKey(chaId, chat.id), lastInteraction ?? 0]),
      ),
  )
  const interaction = chat => interactions.get(chatKey(chat.characterId, chat.chatId))
  return appDataStore
    .listChatActivity()
    .filter(chat => chat.lastPosition !== null && interaction(chat) !== undefined)
    .sort((a, b) => b.messageRevision - a.messageRevision || interaction(b) - interaction(a))
}

async function searchMessages(
  appDataStore,
  characters,
  query,
  { kvPage, exactTranslations = false, isCancelled = () => false } = {},
) {
  const pattern = new RegExp(RegExp.escape(query), 'iu')
  // Only caseless queries can prefilter stored bytes without missing case variants.
  const literal = query.toLowerCase() === query.toUpperCase() ? query : null
  const translation =
    kvPage && (await findTranslations(kvPage, literal, text => excerpt(text, pattern), exactTranslations, isCancelled))
  const required = literal && !translation ? Buffer.from(literal) : null
  const hits = []
  let more = false
  for (const { characterId, chatId, lastPosition } of searchableChats(appDataStore, characters)) {
    // An edit between batches can move a message into the next one.
    const chatHits = new Map()
    for (let to = lastPosition; to >= 0 && chatHits.size <= CHAT_HIT_LIMIT; to -= BATCH_SIZE) {
      const from = to - BATCH_SIZE + 1
      for (const { chatId: messageId, data } of appDataStore.readMessageRange(
        characterId,
        chatId,
        from,
        to,
        required,
      )) {
        if (typeof data !== 'string') continue
        const match = excerpt(data, pattern) ?? translation?.(data)
        if (match) chatHits.set(messageId, { characterId, chatId, messageId, ...match })
        if (chatHits.size > CHAT_HIT_LIMIT) break
      }
      await setImmediate()
      if (isCancelled()) return { hits: [], more: false }
    }
    hits.push(...[...chatHits.values()].slice(0, CHAT_HIT_LIMIT))
    more ||= chatHits.size > CHAT_HIT_LIMIT
    if (hits.length > HIT_LIMIT) return { hits: hits.slice(0, HIT_LIMIT), more: true }
  }
  return { hits, more }
}

export { searchMessages }
