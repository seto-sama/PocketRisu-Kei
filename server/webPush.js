import nodeCrypto from 'node:crypto'
import path from 'node:path'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { getAssetUrl } from '../src/ts/storage/assetTransport.ts'
import { isStoredCardAsset } from '../src/ts/storage/charx.ts'

const RECORD_SIZE = 4096
const VAPID_LIFETIME_SEC = 12 * 60 * 60
const VAPID_SUBJECT = 'https://github.com/seto-sama/PocketRisu-Kei'
const MESSAGE_TTL_SEC = 2 * 60 * 60
const REQUEST_TIMEOUT_MS = 10_000
const UNATTENDED_DELAY_MS = 15_000
const NAME_LIMIT = 80

function createVapidKeys() {
  const { x, y, d } = nodeCrypto
    .generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ format: 'jwk' })
  return {
    publicKey: Buffer.concat([Buffer.of(4), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString(
      'base64url',
    ),
    jwk: { kty: 'EC', crv: 'P-256', x, y, d },
  }
}

// RFC 8292
function vapidAuthorization(endpoint, { publicKey, jwk }) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + VAPID_LIFETIME_SEC,
    sub: VAPID_SUBJECT,
  })}`
  const signature = nodeCrypto.sign('sha256', Buffer.from(unsigned), {
    key: nodeCrypto.createPrivateKey({ key: jwk, format: 'jwk' }),
    dsaEncoding: 'ieee-p1363',
  })
  return `vapid t=${unsigned}.${signature.toString('base64url')}, k=${publicKey}`
}

function createSenderKey() {
  const key = nodeCrypto.createECDH('prime256v1')
  key.generateKeys()
  return key
}

// RFC 8291 with a single RFC 8188 record. Only the RFC test vector passes senderKey and salt.
function encryptPushPayload(payload, keys, { senderKey = createSenderKey(), salt = nodeCrypto.randomBytes(16) } = {}) {
  const receiverPublic = Buffer.from(keys.p256dh, 'base64url')
  const senderPublic = senderKey.getPublicKey()
  const derive = (secret, saltBytes, info, length) =>
    Buffer.from(nodeCrypto.hkdfSync('sha256', secret, saltBytes, info, length))
  const secret = derive(
    senderKey.computeSecret(receiverPublic),
    Buffer.from(keys.auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), receiverPublic, senderPublic]),
    32,
  )
  const cipher = nodeCrypto.createCipheriv(
    'aes-128-gcm',
    derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16),
    derive(secret, salt, 'Content-Encoding: nonce\0', 12),
  )
  const header = Buffer.alloc(5)
  header.writeUInt32BE(RECORD_SIZE)
  header[4] = senderPublic.length
  const body = [cipher.update(payload), cipher.update(Buffer.of(2)), cipher.final(), cipher.getAuthTag()]
  return Buffer.concat([salt, header, senderPublic, ...body])
}

function notificationKind(workflow) {
  if (!workflow?.steps.some(step => step.key === 'model.main')) return null
  if (workflow.status === 'completed' || workflow.status === 'failed') return workflow.status
  if (workflow.status !== 'active') return null
  if (workflow.steps.some(step => step.status === 'waiting_client')) return 'attention'
  return workflow.steps.some(step => step.status === 'failed') ? 'failed' : null
}

function createWebPushService({
  savePath,
  logger,
  isSessionActive,
  isAnyClientFocused,
  getGenerationWorkflow,
  getNotificationCharacter,
  fetch = globalThis.fetch,
}) {
  const file = path.join(savePath, '__web_push')
  let state = null
  if (existsSync(file)) {
    try {
      state = JSON.parse(readFileSync(file, 'utf-8'))
    } catch (error) {
      logger.warn('[Push] Failed to read push subscriptions:', error)
    }
  }
  state ??= { vapid: createVapidKeys(), subscriptions: [] }
  const unattended = new Map()

  function save(subscriptions) {
    const temp = file + '.tmp'
    writeFileSync(temp, JSON.stringify({ vapid: state.vapid, subscriptions }), { mode: 0o600 })
    renameSync(temp, file)
    state.subscriptions = subscriptions
  }

  function removeWhere(matches) {
    const remaining = state.subscriptions.filter(item => !matches(item))
    if (remaining.length !== state.subscriptions.length) save(remaining)
  }

  const remove = endpoint => removeWhere(item => item.endpoint === endpoint)

  async function subscribe(subscription, sessionId, confirm = false) {
    if (confirm && !(await send(subscription, { body: subscription.labels.enabled, tag: 'enabled' }))) return false
    save([
      ...state.subscriptions.filter(item => item.endpoint !== subscription.endpoint),
      { ...subscription, sessionId },
    ])
    return true
  }

  async function send(subscription, message) {
    try {
      const response = await fetch(subscription.endpoint, {
        method: 'POST',
        headers: {
          authorization: vapidAuthorization(subscription.endpoint, state.vapid),
          'content-type': 'application/octet-stream',
          'content-encoding': 'aes128gcm',
          ttl: String(MESSAGE_TTL_SEC),
          urgency: 'high',
        },
        body: encryptPushPayload(JSON.stringify(message), subscription.keys),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      await response.body?.cancel()
      if (response.ok) return true
      if (response.status === 404 || response.status === 410) remove(subscription.endpoint)
      else logger.warn(`[Push] Push service responded with ${response.status}`)
    } catch (error) {
      logger.warn('[Push] Failed to send a notification:', error)
    }
    return false
  }

  async function broadcast(workflow, kind) {
    if (isAnyClientFocused()) return
    try {
      removeWhere(item => !isSessionActive(item.sessionId))
      const { characterId, roomId } = workflow
      const character = state.subscriptions.some(item => item.showCharacter) && getNotificationCharacter(characterId)
      const icon = isStoredCardAsset(character?.image) ? getAssetUrl(character.image) : undefined
      await Promise.all(
        state.subscriptions.map(subscription =>
          send(subscription, {
            ...(subscription.showCharacter && character ? { title: character.name?.slice(0, NAME_LIMIT), icon } : {}),
            body: subscription.labels[kind],
            tag: roomId,
            characterId,
            chatId: roomId,
          }),
        ),
      )
    } catch (error) {
      logger.warn('[Push] Failed to notify devices:', error)
    }
  }

  // A client may still answer the action or retry the failure.
  function watchUnattended(workflowId, kind) {
    clearTimeout(unattended.get(workflowId))
    unattended.delete(workflowId)
    if (!kind || !state.subscriptions.length) return
    const timer = setTimeout(() => {
      unattended.delete(workflowId)
      try {
        const workflow = getGenerationWorkflow(workflowId)
        if (workflow?.status === 'active' && notificationKind(workflow) === kind) void broadcast(workflow, kind)
      } catch (error) {
        logger.warn('[Push] Failed to check workflow:', error)
      }
    }, UNATTENDED_DELAY_MS)
    timer.unref()
    unattended.set(workflowId, timer)
  }

  function notifyWorkflow(workflow) {
    if (!workflow || !state.subscriptions.length) return
    const kind = notificationKind(workflow)
    watchUnattended(workflow.workflowId, workflow.status === 'active' ? kind : null)
    if (kind && workflow.status !== 'active') return broadcast(workflow, kind)
  }

  return { publicKey: state.vapid.publicKey, subscribe, remove, notifyWorkflow, watchUnattended }
}

export { createWebPushService, encryptPushPayload }
