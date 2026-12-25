import { assistantTools } from '../../shared/assistantTool.mjs'
import { AssistantError } from '../assistant/chatgptAuth.js'
import { getUsage, listModels, streamResponse } from '../assistant/responses.js'

const API_PATH = '/api/assistant'
const MAX_MESSAGES = 200
const MAX_TOTAL_CHARS = 1_000_000
// Images attached to a question; counted apart from text, as data URLs are large by nature.
const MAX_IMAGES = 6
const MAX_IMAGE_CHARS = 8_000_000

// Only this shape goes upstream; anything else in the body is dropped.
function chatRequest(body) {
  const { model, instructions, input, inspect } = body ?? {}
  if (typeof model !== 'string' || !model || model.length > 200) return null
  if (typeof instructions !== 'string' || instructions.length > 50_000) return null
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) return null
  let total = instructions.length
  const messages = []
  for (const item of input) {
    if (inspect === true && item?.type === 'inspection') {
      const { name, call_id, arguments: args, output } = item
      if (!assistantTools.some(tool => tool.name === name)) return null
      if (
        typeof call_id !== 'string' ||
        !call_id ||
        call_id.length > 256 ||
        typeof args !== 'string' ||
        typeof output !== 'string'
      ) {
        return null
      }
      total += call_id.length + args.length + output.length
      messages.push(
        { type: 'function_call', name, call_id, arguments: args },
        { type: 'function_call_output', call_id, output },
      )
      continue
    }
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string') return null
    total += item.content.length
    const images = item.role === 'user' && Array.isArray(item.images) ? item.images : []
    if (
      images.length > MAX_IMAGES ||
      !images.every(url => typeof url === 'string' && url.startsWith('data:image/') && url.length <= MAX_IMAGE_CHARS)
    ) {
      return null
    }
    messages.push(
      images.length
        ? {
            role: 'user',
            content: [
              { type: 'input_text', text: item.content },
              ...images.map(url => ({ type: 'input_image', image_url: url })),
            ],
          }
        : { role: item.role, content: item.content },
    )
  }
  if (total > MAX_TOTAL_CHARS) return null
  return { model, instructions, input: messages, inspect: inspect === true }
}

function sendError(res, error) {
  if (error instanceof AssistantError) return res.status(error.status).json({ error: error.message, code: error.code })
  return res.status(502).json({ error: 'The request to Theseus failed', code: 'assistant_failed' })
}

function installAssistantRoutes(app, { checkAuth, assistantAuth, sessions, fetchImpl }) {
  const route = (method, suffix, handler) =>
    app[method](`${API_PATH}${suffix}`, async (req, res) => {
      if (!(await checkAuth(req, res))) return
      try {
        await handler(req, res)
      } catch (error) {
        if (!res.headersSent) sendError(res, error)
        else res.end()
      }
    })

  route('get', '/status', (_req, res) => res.json(assistantAuth.status()))
  route('post', '/login', async (req, res) => res.json(await assistantAuth.startLogin(req.body?.legacy === true)))
  route('post', '/login/complete', async (req, res) => {
    res.json(await assistantAuth.completeLogin(req.body?.callbackUrl))
  })
  route('post', '/logout', async (_req, res) => {
    await assistantAuth.logout()
    res.json(assistantAuth.status())
  })
  const revisionOf = req => {
    const revision = Number(req.query.revision)
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new AssistantError('invalid_revision', 'Invalid revision')
    }
    return revision
  }
  route('get', '/sessions', async (req, res) => {
    res.set('cache-control', 'no-store')
    res.json(await sessions.list(req.query.character))
  })
  route('get', '/sessions/:id', async (req, res) => {
    res.set('cache-control', 'no-store')
    res.json(await sessions.read(req.params.id))
  })
  route('put', '/sessions/:id', async (req, res) => {
    res.json({ revision: await sessions.write(req.params.id, req.body, revisionOf(req)) })
  })
  route('delete', '/sessions/:id', async (req, res) => {
    await sessions.remove(req.params.id)
    res.status(204).end()
  })
  route('get', '/models', async (_req, res) => res.json(await listModels(assistantAuth, { fetchImpl })))
  route('get', '/usage', async (_req, res) => {
    res.set('cache-control', 'no-store')
    res.json(await getUsage(assistantAuth, { fetchImpl }))
  })
  route('post', '/chat', async (req, res) => {
    const request = chatRequest(req.body)
    if (!request) return res.status(400).json({ error: 'Invalid request to Theseus', code: 'invalid_request' })
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const stream = streamResponse(assistantAuth, request, { fetchImpl, signal: controller.signal })
    // Pull the first chunk before committing to 200 so setup errors keep their HTTP status.
    let next = await stream.next()
    res.status(200).setHeader('content-type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    try {
      while (!next.done) {
        res.write(
          JSON.stringify(typeof next.value === 'string' ? { type: 'delta', text: next.value } : next.value) + '\n',
        )
        next = await stream.next()
      }
      res.end(JSON.stringify({ type: 'done' }) + '\n')
    } catch (error) {
      if (controller.signal.aborted) return res.end()
      const code = error instanceof AssistantError ? error.code : 'assistant_failed'
      const message = error instanceof AssistantError ? error.message : 'The request to Theseus failed'
      res.end(JSON.stringify({ type: 'error', code, message }) + '\n')
    }
  })
}

export { installAssistantRoutes }
