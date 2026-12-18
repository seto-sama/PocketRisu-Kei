import { describe, expect, it } from 'vitest'
import { decodeImageGenerationPresetFile, normalizeImageGenerationPresetState } from './presets'

function legacyImageState() {
  return {
    sdProvider: 'novelai',
    NAIApiKey: 'secret',
    imageApiKeyRefs: { novelai: 'key-ref' },
    NAIImgModel: 'nai-diffusion-4-5-full',
    NAIImgConfig: {
      width: 1024,
      height: 1024,
      sampler: 'k_euler_ancestral',
      noise_schedule: 'karras',
      steps: 28,
      scale: 5,
      cfg_rescale: 0,
      legacy_uc: false,
      variety_plus: false,
    },
    comfyUiUrl: 'http://localhost:8188',
    comfyConfig: {
      workflow: '',
      timeout: 30,
    },
    imageGenerationPresets: undefined,
    imageGenerationPresetTags: undefined,
    imageGenerationPresetId: undefined,
  }
}

describe('image generation presets', () => {
  it('initializes the first preset from legacy global settings', () => {
    const state = legacyImageState()
    normalizeImageGenerationPresetState(state as never)
    const preset = state.imageGenerationPresets![0]
    expect(preset.settings.NAIImgSizePreset).toBe('custom')
    expect(preset.settings.NAIImgConfig).toEqual(state.NAIImgConfig)
    expect(preset.settings.sdProvider).toBe('novelai')
  })

  it('decodes imported presets and normalizes legacy tag fields', () => {
    const state = legacyImageState()
    normalizeImageGenerationPresetState(state as never)
    const fallback = state.imageGenerationPresets![0].settings
    const data = new TextEncoder().encode(
      JSON.stringify({
        type: 'risu-image-generation-preset',
        data: {
          name: 'Imported',
          folderId: 'legacy-tag',
          settings: {
            ...fallback,
            sdProvider: 'comfyui',
          },
        },
      }),
    )
    const preset = decodeImageGenerationPresetFile(data, fallback)
    expect(preset.name).toBe('Imported')
    expect(preset.settings.sdProvider).toBe('comfyui')
    expect(preset.tagIds).toEqual(['legacy-tag'])
  })
})
