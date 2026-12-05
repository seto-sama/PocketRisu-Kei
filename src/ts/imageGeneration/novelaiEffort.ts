export const NAI_V5_FULL_MODELS = {
    high: 'nai-diffusion-5-full',
    medium: 'nai-diffusion-5-full-medium',
} as const

export type NAIImageEffort = keyof typeof NAI_V5_FULL_MODELS

// Apply NovelAI's fixed Medium settings only on the server to preserve the preset's High values.
const mediumSettings = Object.freeze({
    steps: 14,
    sampler: 'k_euler_ancestral',
    cfg_rescale: 0,
    ucPreset: 0,
})

export function getNAIImageEffort(model: string): NAIImageEffort {
    return model === NAI_V5_FULL_MODELS.medium ? 'medium' : 'high'
}

export function getNAIImageBaseModel(model: string): string {
    return model === NAI_V5_FULL_MODELS.medium ? NAI_V5_FULL_MODELS.high : model
}

export function getNAIImageFixedSettings(model: string) {
    return model === NAI_V5_FULL_MODELS.medium ? mediumSettings : undefined
}
