import { readNdjson } from '../network/ndjson'
import { forageStorage } from '../storage/client'

// A finished tool call, as the model saw it.
export type ToolCall = { id: string; name: string; args: string; output: string }
// The calls of an answer came before its text.
export type Message = { role: 'user' | 'assistant'; content: string; images?: string[]; calls?: ToolCall[] }
type Call = { type: 'call'; name: string; call_id: string; arguments: string }
export type Inspection = Omit<Call, 'type'> & { type: 'inspection'; output: string }
type StreamEvent =
  Call | { type: 'delta'; text: string } | { type: 'done' } | { type: 'error'; code: string; message: string }

export const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

// Streams one reply through the server and returns the tool calls it ended with.
export async function streamCodex(
  request: { model: string; instructions: string; input: (Message | Inspection)[]; inspect: boolean },
  signal: AbortSignal,
  onText: (text: string) => void,
) {
  const response = await forageStorage.authFetch('/api/assistant/chat', { ...postJson(request), signal })
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error ?? `HTTP ${response.status}`)
  }
  const calls: Call[] = []
  let done = false
  for await (const event of readNdjson<StreamEvent>(response)) {
    if (event.type === 'delta') onText(event.text)
    else if (event.type === 'error') throw new Error(event.message)
    else if (event.type === 'call') calls.push(event)
    else if (event.type === 'done') done = true
  }
  if (!done) throw new Error('Theseus stream interrupted')
  return calls
}
