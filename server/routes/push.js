const LABEL_KINDS = ['completed', 'failed', 'attention', 'enabled']
const LABEL_LIMIT = 200
const PUSH_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', 'updates.push.services.mozilla.com']
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com']

function isPushEndpoint(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const { protocol, hostname, port, username, password } = new URL(value)
  return (
    protocol === 'https:' &&
    !port &&
    !username &&
    !password &&
    (PUSH_HOSTS.includes(hostname) || PUSH_HOST_SUFFIXES.some(suffix => hostname.endsWith(suffix)))
  )
}

function isKey(value, bytes) {
  return typeof value === 'string' && Buffer.from(value, 'base64url').length === bytes
}

function parsePushSubscription(body) {
  const { endpoint, keys } = body?.subscription ?? {}
  if (!isPushEndpoint(endpoint) || !isKey(keys?.p256dh, 65) || !isKey(keys?.auth, 16)) return null
  if (!LABEL_KINDS.every(kind => typeof body.labels?.[kind] === 'string')) return null
  return {
    endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    labels: Object.fromEntries(LABEL_KINDS.map(kind => [kind, body.labels[kind].slice(0, LABEL_LIMIT)])),
    showCharacter: body.showCharacter === true,
  }
}

function installPushRoutes(app, { checkAuth, webPush }) {
  const PUSH_API_PATH = '/api/push'
  app.get(PUSH_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    res.json({ publicKey: webPush.publicKey })
  })
  app.post(PUSH_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    const subscription = parsePushSubscription(req.body)
    if (!subscription) return res.status(400).json({ error: 'Unsupported push subscription' })
    if (!(await webPush.subscribe(subscription, req.authSession.id, req.body.confirm === true))) {
      return res.status(502).json({ error: 'The push service did not accept the notification' })
    }
    res.json({ success: true })
  })
  app.delete(PUSH_API_PATH, async (req, res) => {
    if (!(await checkAuth(req, res))) return
    webPush.remove(req.body?.endpoint)
    res.json({ success: true })
  })
}

export { installPushRoutes }
