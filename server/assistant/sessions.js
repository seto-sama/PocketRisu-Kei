import nodeCrypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { AssistantError } from './chatgptAuth.js'

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/
const EXTENSION = '.jsonl'
const MAX_TITLE = 200
const MAX_CHARACTER_ID = 500
// Longer than any first line the limits above allow.
const INFO_BYTES = 8192

// One file per session. Its first line says which character it belongs to and what a list shows, and its second line
// holds the conversation, so listing never reads whole conversations.
export function createSessionStore({ savePath }) {
  const directory = path.join(savePath, 'theseus')
  const queues = new Map()

  function file(id) {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) throw new AssistantError('invalid_session', 'Invalid session ID')
    return path.join(directory, id + EXTENSION)
  }

  // Saves for one session run in order, so an older body never lands after a newer one.
  function queue(id, task) {
    const target = file(id)
    const run = (queues.get(target) ?? Promise.resolve()).then(() => task(target))
    const settled = run.catch(() => {})
    queues.set(target, settled)
    void settled.then(() => queues.get(target) === settled && queues.delete(target))
    return run
  }

  async function orNull(task) {
    try {
      return await task
    } catch (error) {
      if (error?.code === 'ENOENT') return null
      throw error
    }
  }

  async function readInfo(target) {
    const handle = await fs.open(target)
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(INFO_BYTES), 0, INFO_BYTES, 0)
      return JSON.parse(buffer.toString('utf8', 0, bytesRead).split('\n', 1)[0])
    } finally {
      await handle.close()
    }
  }

  // Newest first. An unreadable file is left alone and only missing from the list.
  async function list(characterId) {
    const names = (await orNull(fs.readdir(directory))) ?? []
    const infos = await Promise.all(
      names
        .filter(name => name.endsWith(EXTENSION))
        .map(name => readInfo(path.join(directory, name)).catch(() => null)),
    )
    return infos.filter(info => info?.characterId === characterId).sort((a, b) => b.savedAt - a.savedAt)
  }

  async function read(id) {
    const text = await orNull(fs.readFile(file(id), 'utf8'))
    if (text === null) throw new AssistantError('session_missing', 'The session no longer exists', 404)
    const [info, content] = text.split('\n', 2)
    return { ...JSON.parse(info), ...JSON.parse(content) }
  }

  // A save must start from the stored revision, so a stale tab cannot replace a newer conversation.
  async function claim(target, base) {
    const current = (await orNull(readInfo(target)))?.revision ?? 0
    if (base !== current) throw new AssistantError('session_conflict', 'The session changed elsewhere', 409)
    return current + 1
  }

  function write(id, value, base) {
    const { characterId, provider, open, title, questions, turns, mask } = value ?? {}
    if (
      typeof characterId !== 'string' ||
      !characterId ||
      characterId.length > MAX_CHARACTER_ID ||
      (provider !== 'codex' && provider !== 'api') ||
      typeof title !== 'string' ||
      !Number.isSafeInteger(questions) ||
      !Array.isArray(turns)
    ) {
      throw new AssistantError('invalid_session', 'Invalid session')
    }
    return queue(id, async target => {
      const info = {
        id,
        characterId,
        provider,
        open: open === true,
        title: title.slice(0, MAX_TITLE),
        questions,
        savedAt: Date.now(),
        revision: await claim(target, base),
      }
      await fs.mkdir(directory, { recursive: true })
      const temporary = path.join(directory, `.${nodeCrypto.randomUUID()}.tmp`)
      try {
        await fs.writeFile(temporary, `${JSON.stringify(info)}\n${JSON.stringify({ turns, mask })}\n`, { mode: 0o600 })
        await fs.rename(temporary, target)
      } finally {
        await fs.unlink(temporary).catch(() => {})
      }
      return info.revision
    })
  }

  const remove = id => queue(id, target => fs.rm(target, { force: true }))

  return { list, read, write, remove }
}
