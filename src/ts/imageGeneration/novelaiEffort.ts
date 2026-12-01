export const NAI_V5_FULL_MODELS = {
    high: 'nai-diffusion-5-full',
    medium: 'nai-diffusion-5-full-medium',
} as const

export type NAIImageEffort = keyof typeof NAI_V5_FULL_MODELS

// NovelAI fixes these for Medium (https://docs.novelai.net/en/image/effort/). Only the
// server applies them, so a preset's High values survive switching effort back and forth.
const mediumSettings = Object.freeze({
    steps: 14,
    sampler: 'k_euler_ancestral',
    cfg_rescale: 0,
    /** Heavy undesired-content preset */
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
