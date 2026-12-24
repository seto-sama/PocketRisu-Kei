import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getAssetUrl } from '../src/ts/storage/assetTransport.ts'
import { createWebPushService, encryptPushPayload } from './webPush.js'

const labels = { completed: 'Done', failed: 'Failed', attention: 'Open the app', enabled: 'On' }
const receiver = createECDH('prime256v1')
const p256dh = receiver.generateKeys().toString('base64url')
const auth = Buffer.alloc(16, 1).toString('base64url')
const device = (id: string, extra = {}) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  keys: { p256dh, auth },
  labels,
  ...extra,
})

let savePath: string
let workflow: ReturnType<typeof chatWorkflow>
let focused: boolean
const activeSessions = new Set<string>()
const fetch = vi.fn()

function createService() {
  return createWebPushService({
    savePath,
    logger: { warn: vi.fn() },
    isSessionActive: (id: string) => activeSessions.has(id),
    isAnyClientFocused: () => focused,
    getGenerationWorkflow: () => workflow,
    getNotificationCharacter: () => ({ name: 'Character', image: 'assets/avatar.png' }),
    fetch,
  })
}
const chatWorkflow = (status: string, steps: Record<string, string> = {}) => ({
  workflowId: 'workflow-1',
  characterId: 'character-1',
  roomId: 'room-1',
  status,
  steps: Object.entries({ 'model.main': 'completed', ...steps }).map(([key, value]) => ({ key, status: value })),
})
function decrypt(body: Buffer) {
  const salt = body.subarray(0, 16)
  const sender = body.subarray(21, 86)
  const derive = (secret: Buffer, saltBytes: Buffer, info: Buffer | string, length: number) =>
    Buffer.from(hkdfSync('sha256', secret, saltBytes, info, length))
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver.getPublicKey(), sender])
  const secret = derive(receiver.computeSecret(sender), Buffer.from(auth, 'base64url'), info, 32)
  const decipher = createDecipheriv(
    'aes-128-gcm',
    derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16),
    derive(secret, salt, 'Content-Encoding: nonce\0', 12),
  )
  decipher.setAuthTag(body.subarray(-16))
  const record = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()])
  return JSON.parse(record.subarray(0, -1).toString())
}
const sentTo = () => fetch.mock.calls.map(([url]) => String(url).split('/').at(-1))

beforeEach(() => {
  vi.useFakeTimers()
  savePath = mkdtempSync(join(tmpdir(), 'risu-push-'))
  focused = false
  activeSessions.clear()
  activeSessions.add('session-1')
  fetch.mockReset().mockImplementation(async () => new Response(null, { status: 201 }))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(savePath, { recursive: true, force: true })
})

it('keeps keys and subscriptions across restarts', async () => {
  const first = createService()
  await first.subscribe(device('a'), 'session-1')
  const second = createService()
  expect(second.publicKey).toBe(first.publicKey)
  await second.notifyWorkflow(chatWorkflow('completed'))
  expect(sentTo()).toEqual(['a'])
})

it('keeps the last accepted subscription when a confirmation fails', async () => {
  const service = createService()
  await service.subscribe(device('a'), 'session-1')
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
  expect(await service.subscribe(device('a', { showCharacter: true }), 'session-1', true)).toBe(false)
  expect(decrypt(fetch.mock.calls[0][1].body)).toEqual({ body: labels.enabled, tag: 'enabled' })
  await createService().notifyWorkflow(chatWorkflow('completed'))
  expect(decrypt(fetch.mock.calls[1][1].body)).not.toHaveProperty('title')
})

it('notifies about finished chat replies only, and only while nobody is looking', async () => {
  const service = createService()
  await service.subscribe(device('a'), 'session-1')
  await service.notifyWorkflow(chatWorkflow('cancelled'))
  await service.notifyWorkflow({ ...chatWorkflow('completed'), steps: [{ key: 'request.llm', status: 'completed' }] })
  focused = true
  await service.notifyWorkflow(chatWorkflow('completed'))
  expect(fetch).not.toHaveBeenCalled()
  focused = false
  await service.notifyWorkflow(chatWorkflow('failed'))
  expect(fetch).toHaveBeenCalledOnce()
})

it('includes the name and same-origin avatar only on devices that opted in', async () => {
  const service = createService()
  await service.subscribe(device('a'), 'session-1')
  await service.subscribe(device('b', { showCharacter: true }), 'session-1')
  await service.notifyWorkflow(chatWorkflow('completed'))
  const message = { body: 'Done', tag: 'room-1', characterId: 'character-1', chatId: 'room-1' }
  expect(fetch.mock.calls.map(([, init]) => decrypt(init.body))).toEqual([
    message,
    { title: 'Character', icon: getAssetUrl('assets/avatar.png'), ...message },
  ])
})

it.each([
  ['attention', { postprocess: 'waiting_client' }],
  ['failed', { 'model.main': 'failed' }],
] as const)('reports %s only when no client handles it', async (kind, steps) => {
  const service = createService()
  await service.subscribe(device('a'), 'session-1')
  function start() {
    workflow = chatWorkflow('active', steps)
    if (kind === 'failed') service.watchUnattended(workflow.workflowId, kind)
    else service.notifyWorkflow(workflow)
  }
  start()
  workflow = chatWorkflow('active')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fetch).not.toHaveBeenCalled()
  start()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fetch).toHaveBeenCalledOnce()
  expect(decrypt(fetch.mock.calls[0][1].body).body).toBe(labels[kind])
})

it('forgets signed-out sessions and expired subscriptions', async () => {
  activeSessions.add('session-2')
  const service = createService()
  for (const id of ['a', 'b']) await service.subscribe(device(id), 'session-1')
  await service.subscribe(device('c'), 'session-2')
  activeSessions.delete('session-2')
  fetch.mockImplementation(async url => new Response(null, { status: String(url).endsWith('/b') ? 410 : 201 }))
  await service.notifyWorkflow(chatWorkflow('completed'))
  expect(sentTo()).toEqual(['a', 'b'])
  fetch.mockClear()
  await service.notifyWorkflow(chatWorkflow('completed'))
  expect(sentTo()).toEqual(['a'])
})

it('matches the RFC 8291 example message', () => {
  const senderKey = createECDH('prime256v1')
  senderKey.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'))
  const body = encryptPushPayload(
    'When I grow up, I want to be a watermelon',
    {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    },
    { senderKey, salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') },
  )
  expect(body.toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  )
})

it('signs a VAPID token for the push service origin with the advertised key', async () => {
  const service = createService()
  await service.subscribe(device('a'), 'session-1', true)
  const header = fetch.mock.calls[0][1].headers.authorization
  const [, token, publicKey] = /^vapid t=(.+), k=(.+)$/.exec(header)!
  expect(publicKey).toBe(service.publicKey)
  const raw = Buffer.from(publicKey, 'base64url')
  const [head, claims, signature] = token.split('.')
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
    aud: 'https://fcm.googleapis.com',
    sub: expect.stringMatching(/^https:/),
  })
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  })
  expect(
    verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  ).toBe(true)
})
