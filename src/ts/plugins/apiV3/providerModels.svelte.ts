import type { LLMModel } from 'src/ts/model/types'

// Pickers must react when API 3.0 plugins register providers after the UI mounts.
export const v3ProviderModels: LLMModel[] = $state([])
