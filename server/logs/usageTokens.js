function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null
}

function mergeUsage(target, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const assign = (key, ...values) => {
    for (const value of values) {
      const normalized = number(value)
      if (normalized !== null) target[key] = normalized
    }
  }
  assign('promptTokens', raw.promptTokens, raw.prompt_tokens, raw.input_tokens, raw.promptTokenCount)
  assign('completionTokens', raw.completionTokens, raw.completion_tokens, raw.output_tokens)
  // Gemini reports thinking outside its candidate count.
  assign('candidateTokens', raw.candidatesTokenCount)
  assign('thoughtTokens', raw.thoughtsTokenCount)
  if (target.candidateTokens !== undefined || target.thoughtTokens !== undefined) {
    target.completionTokens = (target.candidateTokens ?? 0) + (target.thoughtTokens ?? 0)
  }
  assign('totalTokens', raw.totalTokens, raw.total_tokens, raw.totalTokenCount)
  assign(
    'cachedTokens',
    raw.cachedTokens,
    raw.cached_tokens,
    raw.cachedContentTokenCount,
    raw.prompt_tokens_details?.cached_tokens,
    raw.input_tokens_details?.cached_tokens,
  )
  assign('cacheReadTokens', raw.cacheReadTokens, raw.cache_read_input_tokens, raw.cache_read_tokens)
  assign('cacheCreationTokens', raw.cacheCreationTokens, raw.cache_creation_input_tokens, raw.cache_creation_tokens)
  assign(
    'reasoningTokens',
    raw.reasoningTokens,
    raw.reasoning_tokens,
    raw.completion_tokens_details?.reasoning_tokens,
    raw.output_tokens_details?.reasoning_tokens,
    raw.thoughtsTokenCount,
  )
}

export { mergeUsage }
