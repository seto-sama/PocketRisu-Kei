import { createEntityId } from '../id'
import { forageStorage } from '../storage/client'
import type { AssistantProvider, Turn } from './assistantClient.svelte'
import { newReviewed, type Reviewed } from './proposals'
import type { MaskSession, StoredMask } from './structureMask'

// What the list of past sessions shows, without the conversation.
export type SessionInfo = {
  id: string
  // The card that was open for the latest question, shown in the list. Empty when none was.
  characterId: string
  provider: AssistantProvider
  open: boolean
  title: string
  savedAt: number
  // The saved version this copy continues from; 0 before the first save.
  revision: number
}
export type Session = Omit<SessionInfo, 'savedAt'> & {
  turns: Turn[]
  // Codex sessions keep the mask their placeholders refer to: as saved, and once a turn needs it, live.
  mask: StoredMask | null
  masker: MaskSession | null
  // What the model has read, so later questions need not read it again. Lost on reload.
  reviewed: Reviewed
  // Turns, edits and images still running, which save the session when they end.
  running: number
  // The contents last stored, so only changes are saved.
  stored: string
  // Deleted, or replaced by a newer copy, so nothing may save it anymore.
  dropped: boolean
}

const STORED_TURNS = 100

export const newSession = (provider: AssistantProvider): Session => ({
  id: createEntityId(),
  characterId: '',
  provider,
  open: true,
  title: '',
  revision: 0,
  turns: [],
  mask: null,
  masker: null,
  reviewed: newReviewed(),
  running: 0,
  stored: '',
  dropped: false,
})

export const infoOf = (session: Session): SessionInfo => {
  const { id, characterId, provider, open, title, revision } = session
  return { id, characterId, provider, open, title, revision, savedAt: Date.now() }
}

// Proposal callbacks are dropped by JSON and cannot be restored. Full attached images would bloat every save.
function serialize({ characterId, provider, open, title, turns, mask, masker }: Session) {
  const kept = turns.slice(-STORED_TURNS)
  return JSON.stringify(
    { characterId, provider, open, title, turns: kept, mask: masker?.export() ?? mask },
    (key, value) => (key === 'image' ? undefined : value),
  )
}

let queue: Promise<unknown> = Promise.resolve()
// Requests run one at a time, so a load never misses a save made before it or races one made after it.
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task)
  queue = run.catch(() => undefined)
  return run
}

async function request(path: string, init?: RequestInit) {
  const response = await forageStorage.authFetch('/api/assistant/sessions' + path, init)
  if (!response.ok && response.status !== 409) throw new Error(`HTTP ${response.status}`)
  return response
}

const put = ({ id, revision }: Pick<Session, 'id' | 'revision'>, body: string) =>
  request(`/${id}?revision=${revision}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
  })

// Resolves to the previous ID when the session had changed elsewhere and was saved as a new one, so both are kept.
export async function saveSession(session: Session): Promise<string | undefined> {
  if (!session.turns.length || session.dropped) return
  const body = serialize(session)
  return enqueue(async () => {
    if (session.dropped || session.stored === body) return
    let previousId: string | undefined
    let response = await put(session, body)
    if (response.status === 409) {
      const id = createEntityId()
      response = await put({ id, revision: 0 }, body)
      previousId = session.id
      session.id = id
    }
    session.revision = (await response.json()).revision
    session.stored = body
    return previousId
  })
}

export const listSessions = (): Promise<SessionInfo[]> => enqueue(async () => (await request('')).json())

export function loadSession(id: string): Promise<Session> {
  return enqueue(async () => {
    const saved = await (await request('/' + id)).json()
    const { characterId, provider, open, title, revision, turns, mask } = saved
    const session: Session = { ...newSession(provider), id, characterId, open, title, revision, turns, mask }
    // Sessions used to belong to one character, so their turns did not name it.
    const unnamed = !session.turns.some(turn => turn.characterId)
    for (const turn of session.turns) {
      if (unnamed && characterId) turn.characterId = characterId
      for (const change of turn.proposals ?? []) if (change.status === 'pending') change.status = 'stale'
      for (const image of turn.images ?? []) if (image.status === 'generating') image.status = 'failed'
    }
    session.stored = serialize(session)
    return session
  })
}

// Reads the ID when its turn comes, since a save before it may have moved the session to a new one.
export const deleteStoredSession = (session: { id: string; dropped?: boolean }) =>
  enqueue(async () => {
    await request('/' + session.id, { method: 'DELETE' })
    session.dropped = true
  })
