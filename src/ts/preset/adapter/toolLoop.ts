import type {
  AdapterChatMessage,
  AdapterChatResponse,
  AdapterImagePart,
  AdapterReasoningPart,
  AdapterToolCall,
} from './types'

// Persisted markers let tool calls round-trip on the next request.
export interface ToolStepResult {
  text: string
  encoded?: string
  images?: AdapterImagePart[]
}
export interface ToolLoopDeps {
  send: (messages: AdapterChatMessage[]) => Promise<AdapterChatResponse>
  executeTool: (call: AdapterToolCall) => Promise<ToolStepResult>
  // Keep tool-step limits separate from network retries to avoid rerunning executed tools.
  maxSteps: number
  // Inject formatting to keep Risu's <Thoughts> convention out of this loop.
  formatReasoning?: (reasoning?: AdapterReasoningPart[]) => string
  // Check each call so cancellation stops later write-side tools in a parallel batch.
  abortSignal?: AbortSignal
  // Tool rounds cannot stream, so callers see the text so far after each round instead.
  onStep?: (text: string) => void
}

export async function runToolLoop(initial: AdapterChatMessage[], deps: ToolLoopDeps): Promise<string> {
  const convo = initial.slice()
  const parts: string[] = []
  let executedAny = false
  for (let step = 0; ; step++) {
    let response: AdapterChatResponse
    try {
      response = await deps.send(convo)
    } catch (err) {
      // Do not throw after side effects; outer retries would run those tools again.
      if (!executedAny) throw err
      parts.push('[ModelPreset: follow-up request failed after tool execution]')
      return joinParts(parts)
    }
    const head = deps.formatReasoning?.(response.reasoning) ?? ''
    const segment = head + (response.text ?? '')
    if (segment.length > 0) {
      parts.push(segment)
      deps.onStep?.(joinParts(parts))
    }
    const calls = response.toolCalls ?? []
    if (calls.length === 0) break
    if (step >= deps.maxSteps) {
      parts.push(`[ModelPreset: maximum tool steps (${deps.maxSteps}) reached]`)
      break
    }
    // Keep the assistant tool call before results; some models reject follow-ups
    // that omit their previous reasoning or signature.
    convo.push({
      role: 'assistant',
      content: response.text,
      toolCalls: calls,
      reasoning: response.reasoning,
      providerEcho: response.providerEcho,
    })
    const images: AdapterImagePart[] = []
    for (const call of calls) {
      // Return partial output so outer retries cannot replay tools already run.
      if (deps.abortSignal?.aborted) {
        parts.push('[ModelPreset: aborted before completing tool calls]')
        return joinParts(parts)
      }
      // Mark first: a later persistence failure must not make outer retries
      // rerun a tool that already caused side effects.
      executedAny = true
      let result: ToolStepResult
      try {
        result = await deps.executeTool(call)
      } catch {
        parts.push('[ModelPreset: tool execution failed]')
        return joinParts(parts)
      }
      convo.push({ role: 'tool', content: result.text, toolCallId: call.id, name: call.name })
      if (result.encoded) parts.push(result.encoded.trim())
      if (result.images) images.push(...result.images)
    }
    // Not every provider accepts images inside a tool result, but all accept them from the user.
    if (images.length > 0) convo.push({ role: 'user', content: 'Images returned by the tool calls above.', images })
  }
  return joinParts(parts)
}

function joinParts(parts: string[]): string {
  return parts.filter(p => p.length > 0).join('\n\n')
}
