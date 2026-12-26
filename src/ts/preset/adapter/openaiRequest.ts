import type { ModelPreset } from '../types.ts'
import type { AdapterChatOptions, AdapterCredential, AdapterImagePart, AdapterPreparedRequest } from './types.ts'
import { applyBedrockAuthentication, resolveBedrockRegion } from './amazonBedrock.ts'
import { applyOpenAiApiModeEndpoint, supportsOpenAiPromptCacheControls } from './openaiApiMode.ts'
import { prepareAdapterRequest } from './resolveCredential.ts'

export async function prepareOpenAiRequest(
  preset: ModelPreset,
  options: AdapterChatOptions,
  credential: AdapterCredential | undefined,
  modelId: string,
) {
  const supportsPromptCacheBreakpoints = supportsOpenAiPromptCacheControls(modelId)
  const prepared = await prepareAdapterRequest({
    preset,
    credential,
    tokenCache: options.tokenCache,
    abortSignal: options.abortSignal,
    generatedBodyDefaults:
      supportsPromptCacheBreakpoints && options.promptCacheKey
        ? { prompt_cache_key: options.promptCacheKey }
        : undefined,
  })
  applyOpenAiApiModeEndpoint(preset, prepared)
  if (!supportsPromptCacheBreakpoints) delete prepared.body.prompt_cache_options
  if (!options.tools?.length) {
    delete prepared.body.tools
    delete prepared.body.parallel_tool_calls
    delete prepared.body.tool_choice
  }
  return { prepared, supportsPromptCacheBreakpoints }
}

export function authenticateOpenAiRequest(
  preset: ModelPreset,
  prepared: AdapterPreparedRequest,
  credential: AdapterCredential | undefined,
): AdapterPreparedRequest | Promise<AdapterPreparedRequest> {
  if (preset.profileSnapshot.endpoint.kind !== 'amazon-bedrock-mantle') return prepared
  return applyBedrockAuthentication(prepared, credential, resolveBedrockRegion(preset))
}

export function toDataUrl(image: AdapterImagePart): string {
  return `data:${image.mime ?? 'image/png'};base64,${image.base64}`
}
