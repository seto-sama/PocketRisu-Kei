import type { LLMModel } from 'src/ts/model/types'

// Module-level rune so model/profile pickers react when API 3.0 plugins finish
// registering providers asynchronously after their UI has already mounted.
export const v3ProviderModels: LLMModel[] = $state([])
