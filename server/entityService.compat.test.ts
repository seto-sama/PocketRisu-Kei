import { afterAll, describe, expect, test } from 'vitest'
import { createDelta } from '../shared/guardedDelta.mjs'
import { applyChatReadDelta, readChatSyncCursor, type ChatSyncCursor } from '../src/ts/storage/chatReadDelta'
import { decode as decodeMessagePack } from 'msgpackr'
import { databaseToEntities, databaseToInitialEntities, diffEntities, entitiesToDatabase } from '../shared/entities.mjs'
import { spawnServer, type ServerHandle } from './testSupport/compat/spawnServer.js'
import { createClient, type RisuClient } from './testSupport/compat/client.js'
import { normalizeBackup } from './testSupport/compat/normalize.js'

const servers: ServerHandle[] = []
afterAll(async () => {
  await Promise.allSettled(servers.map(server => server.cleanup()))
})

async function bootClients(count: number) {
  const server = await spawnServer()
  servers.push(server)
  const clients = await Promise.all(Array.from({ length: count }, () => createClient(server.port, server.password)))
  return { server, clients }
}

function chat(id: string, text: string) {
  return {
    id,
    name: id,
    message: [{ chatId: `${id}-message-0`, role: 'char', data: text }],
  }
}

function database(owner = 'initial') {
  return {
    owner,
    language: 'ko',
    characters: [
      {
        chaId: 'character-1',
        name: 'Character',
        chats: [chat('chat-a', 'A0'), chat('chat-b', 'B0'), chat('chat-c', 'C0')],
      },
    ],
  }
}

async function initialize(client: RisuClient, value = database()) {
  return client.fetch('/api/cosmos/initialize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...databaseToInitialEntities(value), expectedRevision: 0 }),
  })
}

async function readChat(client: RisuClient, id: string) {
  const response = await client.fetch(`/api/chat-content/character-1/${id}`)
  expect(response.status).toBe(200)
  return decodeMessagePack(Buffer.from(await response.arrayBuffer())) as any
}

async function writeChat(client: RisuClient, id: string, before: unknown, after: unknown) {
  return client.fetch(`/api/chat-content/character-1/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes: createDelta(before, after) }),
  })
}

describe('relational projection boundary (real server)', () => {
  test('three first-run clients elect one initializer without losing its chat body', async () => {
    const { clients } = await bootClients(3)
    const pristine = await clients[0].fetch('/api/cosmos/bootstrap')
    expect(pristine.status).toBe(200)
    expect(await pristine.json()).toMatchObject({
      entries: [
        { target: { kind: 'settings' }, value: {} },
        { target: { kind: 'character-index' }, value: [] },
      ],
      initialized: false,
      revision: 0,
    })
    const responses = await Promise.all(
      clients.map((client, index) => initialize(client, database(`client-${index + 1}`))),
    )
    expect(responses.map(response => response.status).sort()).toEqual([200, 409, 409])
    const projection = (await (await clients[1].fetch('/api/cosmos/bootstrap')).json()) as any
    const projectedDatabase = entitiesToDatabase(projection.entries)
    expect(['client-1', 'client-2', 'client-3']).toContain(projectedDatabase.owner)
    expect(projectedDatabase.characters[0].chats[0]).not.toHaveProperty('message')
    const hydrated = await readChat(clients[2], 'chat-a')
    expect(hydrated.message).toMatchObject([{ chatId: 'chat-a-message-0', role: 'char', data: 'A0' }])
    const characterStats = (await (await clients[0].fetch('/api/database/stats/characters')).json()) as any
    expect(characterStats.characters).toEqual(
      expect.arrayContaining([expect.objectContaining({ chaId: 'character-1', chatBytes: expect.any(Number) })]),
    )
    expect(characterStats.characters[0].chatBytes).toBeGreaterThan(0)
  })

  test('three clients can commit unrelated chats while overlapping edits conflict', async () => {
    const { clients } = await bootClients(3)
    expect((await initialize(clients[0])).status).toBe(200)
    const ids = ['chat-a', 'chat-b', 'chat-c']
    const current = await Promise.all(ids.map((id, index) => readChat(clients[index], id)))
    const writes = await Promise.all(
      ids.map((id, index) =>
        writeChat(clients[index], id, current[index], {
          ...current[index],
          message: [
            ...current[index].message,
            { chatId: `${id}-message-1`, role: 'user', data: `from-client-${index + 1}` },
          ],
        }),
      ),
    )
    expect(writes.map(response => response.status)).toEqual([200, 200, 200])
    const sharedA = await Promise.all([readChat(clients[0], 'chat-a'), readChat(clients[1], 'chat-a')])
    const conflicting = await Promise.all([
      writeChat(clients[0], 'chat-a', sharedA[0], {
        ...sharedA[0],
        message: sharedA[0].message.map((message: any, index: number) =>
          index === 0 ? { ...message, data: 'race-one' } : message,
        ),
      }),
      writeChat(clients[1], 'chat-a', sharedA[1], {
        ...sharedA[1],
        message: sharedA[1].message.map((message: any, index: number) =>
          index === 0 ? { ...message, data: 'race-two' } : message,
        ),
      }),
    ])
    expect(conflicting.map(response => response.status).sort()).toEqual([200, 409])
    const { raw } = normalizeBackup(await clients[2].exportBackup())
    const chats = (raw as any).characters[0].chats
    expect(chats[0].message.map((message: any) => message.data)).toEqual(expect.arrayContaining(['from-client-1']))
    expect(chats[1].message.map((message: any) => message.data)).toEqual(expect.arrayContaining(['from-client-2']))
    expect(chats[2].message.map((message: any) => message.data)).toEqual(expect.arrayContaining(['from-client-3']))
    expect(['race-one', 'race-two']).toContain(chats[0].message[0].data)
  })

  test('chat commits store carried bookmarks and settings drop bindings of removed bookmark tags', async () => {
    const {
      clients: [client],
    } = await bootClients(1)
    const initial = {
      ...database(),
      bookmarkTags: [
        { id: 'tag-1', name: 'Tag' },
        { id: 'tag-2', name: 'Kept' },
      ],
    }
    expect((await initialize(client, initial)).status).toBe(200)
    const before = await readChat(client, 'chat-b')
    const saved = await writeChat(client, 'chat-b', before, {
      ...before,
      bookmarks: ['chat-b-message-0', 'missing-message'],
      bookmarkNames: { 'chat-b-message-0': 'Imported' },
      bookmarkTagIds: { 'chat-b-message-0': ['tag-1', 'tag-2', 'pending-tag'] },
    })
    expect(saved.status, await saved.clone().text()).toBe(200)
    expect(await readChat(client, 'chat-b')).toEqual(before)
    const bookmarks = async () => ((await (await client.fetch('/api/bookmarks')).json()) as any).entries
    expect(await bookmarks()).toEqual([
      expect.objectContaining({
        chatId: 'chat-b',
        messageId: 'chat-b-message-0',
        name: 'Imported',
        messageIndex: 0,
        preview: 'B0',
        tagIds: ['tag-1', 'tag-2', 'pending-tag'],
      }),
    ])
    const current = entitiesToDatabase(((await (await client.fetch('/api/cosmos/bootstrap')).json()) as any).entries)
    const next = { ...current, bookmarkTags: [{ id: 'tag-2', name: 'Kept' }] }
    const removed = await client.fetch('/api/cosmos/batch', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operations: diffEntities(databaseToEntities(current), databaseToEntities(next)) }),
    })
    expect(removed.status, await removed.clone().text()).toBe(200)
    expect((await bookmarks())[0].tagIds).toEqual(['tag-2', 'pending-tag'])
  })

  test('chat HTTP deltas reconstruct canonical edits and prune bookmarks of deleted messages and chats', async () => {
    const {
      clients: [client],
    } = await bootClients(1)
    const source = {
      id: 'synthetic-chat',
      name: 'Synthetic chat',
      note: 'before',
      message: Array.from({ length: 4 }, (_, i) => ({
        chatId: `synthetic-${i}`,
        role: 'user',
        data: `message-${i}`,
      })),
    }
    const initial = database()
    initial.characters[0].chats[0] = source
    expect((await initialize(client, initial)).status).toBe(200)
    const path = `/api/chat-content/character-1/${source.id}`
    const read = (sync?: ChatSyncCursor) =>
      client.fetch(path, {
        headers: sync ? { 'x-chat-base-revision': String(sync.revision), 'x-chat-base-epoch': sync.epoch } : {},
      })
    const first = await read()
    expect(first.status).toBe(200)
    const base = {
      chat: decodeMessagePack(new Uint8Array(await first.arrayBuffer())),
      sync: readChatSyncCursor(first.headers),
    }
    expect(base.sync).toBeDefined()
    expect(base.chat).toEqual(source)
    expect(
      (
        await client.fetch('/api/bookmarks', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ characterId: 'character-1', chatId: source.id, messageId: 'synthetic-1' }),
        })
      ).status,
    ).toBe(200)
    const edited = structuredClone(source)
    edited.note = 'edited note'
    edited.message.splice(1, 1)
    edited.message[1].data = 'edited message'
    edited.message.reverse()
    edited.message.push({ chatId: 'synthetic-new', role: 'char', data: 'new message' })
    const saved = await writeChat(client, source.id, source, edited)
    expect(saved.status).toBe(200)
    const received = await read(base.sync)
    expect(received.headers.get('x-chat-delta')).toBe('1')
    expect(received.headers.get('cache-control')).toBe('private, no-store')
    const bytes = new Uint8Array(await received.arrayBuffer())
    const delta = decodeMessagePack(bytes)
    expect(delta.messages.map(message => message.chatId).sort()).toEqual(['synthetic-2', 'synthetic-new'])
    const sync = readChatSyncCursor(received.headers)
    expect(applyChatReadDelta(base, delta)).toEqual(edited)
    expect(((await (await client.fetch('/api/bookmarks')).json()) as any).entries).toEqual([])
    const unchanged = await read(sync)
    expect(unchanged.headers.get('x-chat-delta')).toBe('1')
    expect(decodeMessagePack(new Uint8Array(await unchanged.arrayBuffer()))).toEqual({
      chat: { id: source.id, name: source.name, note: edited.note },
      messages: [],
    })
    const reset = await read({ ...sync, epoch: 'previous-server-session' })
    expect(reset.headers.has('x-chat-delta')).toBe(false)
    expect(decodeMessagePack(new Uint8Array(await reset.arrayBuffer()))).toEqual(edited)
    const nested = await client.fetch(path, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        changes: [
          {
            kind: 'value',
            path: ['message', { key: 'chatId', value: 'synthetic-0' }, 'data'],
            before: { exists: true, value: source.message[0].data },
            after: { exists: true, value: 'nested edit' },
          },
        ],
      }),
    })
    expect(nested.status).toBe(200)
    const afterFallback = await read(sync)
    const fallbackDelta = decodeMessagePack(new Uint8Array(await afterFallback.arrayBuffer()))
    expect(fallbackDelta.messages).toEqual([{ ...source.message[0], data: 'nested edit' }])
    const afterNestedEdit = structuredClone(edited)
    afterNestedEdit.message.find(message => message.chatId === 'synthetic-0').data = 'nested edit'
    expect(applyChatReadDelta({ chat: edited, sync }, fallbackDelta)).toEqual(afterNestedEdit)
    expect(
      (
        await client.fetch('/api/bookmarks', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            characterId: 'character-1',
            chatId: 'chat-b',
            messageId: 'chat-b-message-0',
          }),
        })
      ).status,
    ).toBe(200)
    const current = entitiesToDatabase(((await (await client.fetch('/api/cosmos/bootstrap')).json()) as any).entries)
    const withoutChat = structuredClone(current)
    withoutChat.characters[0].chats = withoutChat.characters[0].chats.filter((value: any) => value.id !== 'chat-b')
    const deleted = await client.fetch('/api/cosmos/batch', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        operations: diffEntities(databaseToEntities(current), databaseToEntities(withoutChat)),
      }),
    })
    expect(deleted.status, await deleted.clone().text()).toBe(200)
    expect(((await (await client.fetch('/api/bookmarks')).json()) as any).entries).toEqual([])
  })
})
