import type { AdapterChatMessage } from './types.ts'
import type { ModelPreset } from '../types.ts'
import { getPresetModelIdValue } from '../runtime/effectiveConfig.ts'
import { ModelPresetAdapterError } from './error.ts'
import { normalizeCloudflareAiModelId } from './cloudflareEndpoint.ts'

// The wire model ID bypasses customBody to prevent model or Google endpoint redirection.
export function resolveWireModelId(preset: ModelPreset, options: { vendorName?: string } = {}): string {
  const vendorName = options.vendorName ?? 'Adapter'
  const modelId = getPresetModelIdValue(preset)
  if (typeof modelId === 'string' && modelId.length > 0) {
    return preset.profileSnapshot.endpoint.kind === 'cloudflare-ai' ? normalizeCloudflareAiModelId(modelId) : modelId
  }
  throw new ModelPresetAdapterError(
    'invalid-request',
    preset.profileSnapshot.schema.some(
      field => field.semantic === 'modelId' || (field.semantic === undefined && field.key === 'modelId'),
    )
      ? `${vendorName} adapter requires a non-empty string modelId user value`
      : `${vendorName} adapter requires a modelId`,
  )
}

export function collectSystemAndChat(messages: AdapterChatMessage[]): {
  system: string
  chat: AdapterChatMessage[]
  systemCachePoint: boolean
} {
  const systems: string[] = []
  const chat: AdapterChatMessage[] = []
  let systemCachePoint = false
  for (const message of messages) {
    if (message.role === 'system') {
      systems.push(message.content)
      if (message.cachePoint) systemCachePoint = true
    } else {
      chat.push(message)
    }
  }
  return { system: systems.join('\n\n'), chat, systemCachePoint }
}

export function parseToolArgs(args: string): unknown {
  try {
    return JSON.parse(args)
  } catch {
    return {}
  }
}
