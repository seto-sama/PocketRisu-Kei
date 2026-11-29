import { describe, expect, it } from 'vitest'
import {
    captureNAIImageCoreSettings,
    createImageGenerationPreset,
    decodeImageGenerationPresetFile,
    duplicateImageGenerationPreset,
    getNAIImageDimensions,
    getCurrentImageGenerationPreset,
    normalizeImageGenerationPresetState,
} from './presets'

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
            autoSmea: false,
            use_coords: false,
            legacy_uc: false,
            v4_prompt: { caption: { base_caption: '', char_captions: [] }, use_coords: false, use_order: true },
            v4_negative_prompt: { caption: { base_caption: '', char_captions: [] }, legacy_uc: false },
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

    it('uses the selected preset as the source without copying it back to globals', () => {
        const state = legacyImageState()
        normalizeImageGenerationPresetState(state as never)
        const comfySettings = {
            ...state.imageGenerationPresets![0].settings,
            sdProvider: 'comfyui',
        }
        state.imageGenerationPresets!.push(createImageGenerationPreset('Comfy', comfySettings))
        state.imageGenerationPresetId = 1

        expect(getCurrentImageGenerationPreset(state as never).settings.sdProvider).toBe('comfyui')
        expect(state.sdProvider).toBe('novelai')
    })

    it('maps official NovelAI size presets across all orientations', () => {
        expect(getNAIImageDimensions('small', 'landscape')).toEqual([768, 512])
        expect(getNAIImageDimensions('small', 'portrait')).toEqual([512, 768])
        expect(getNAIImageDimensions('small', 'square')).toEqual([640, 640])
        expect(getNAIImageDimensions('normal', 'landscape')).toEqual([1216, 832])
        expect(getNAIImageDimensions('normal', 'portrait')).toEqual([832, 1216])
        expect(getNAIImageDimensions('normal', 'square')).toEqual([1024, 1024])
        expect(getNAIImageDimensions('large', 'landscape')).toEqual([1536, 1024])
        expect(getNAIImageDimensions('large', 'portrait')).toEqual([1024, 1536])
        expect(getNAIImageDimensions('large', 'square')).toEqual([1472, 1472])
    })

    it('duplicates reactive settings and tags without sharing edits with the original', () => {
        const state = legacyImageState()
        normalizeImageGenerationPresetState(state as never)
        const first = state.imageGenerationPresets![0]
        first.tagIds = ['tag-a']
        first.settings = new Proxy(first.settings, {})

        const duplicate = duplicateImageGenerationPreset(state as never, 0, 'Copy')

        expect(state.imageGenerationPresetId).toBe(1)
        expect(duplicate?.name).toBe(`${first.name} Copy`)
        expect(duplicate?.id).not.toBe(first.id)
        expect(duplicate?.settings.NAIImgConfig).toEqual(first.settings.NAIImgConfig)
        expect(duplicate?.tagIds).toEqual(['tag-a'])

        duplicate!.settings.NAIImgConfig.width = 768
        duplicate!.tagIds!.push('tag-b')

        expect(first.settings.NAIImgConfig.width).toBe(1024)
        expect(first.tagIds).toEqual(['tag-a'])
    })

    it('loads a saved preset without the compatibility field as disabled', () => {
        const state = legacyImageState()
        state.imageGenerationPresets = [{
            id: 'saved-preset',
            name: 'Saved preset',
            settings: {
                sdProvider: 'novelai',
                NAIImgConfig: state.NAIImgConfig,
                comfyConfig: state.comfyConfig,
            },
        }] as never
        normalizeImageGenerationPresetState(state as never)

        expect(state.imageGenerationPresets![0].settings.animaArtistTagCompatibility).toBe(false)
    })

    it('captures only lightweight fields for the quick editor', () => {
        const state = legacyImageState()
        normalizeImageGenerationPresetState(state as never)

        const draft = captureNAIImageCoreSettings(state.imageGenerationPresets![0].settings)

        expect(draft).not.toHaveProperty('NAIApiKey')
        expect(draft.NAIImgConfig).toEqual({
            width: 1024,
            height: 1024,
            sampler: 'k_euler_ancestral',
            noise_schedule: 'karras',
            steps: 28,
            scale: 5,
            cfg_rescale: 0,
        })
    })

    it('decodes imported presets and normalizes legacy tag fields', () => {
        const state = legacyImageState()
        normalizeImageGenerationPresetState(state as never)
        const fallback = state.imageGenerationPresets![0].settings
        const data = new TextEncoder().encode(JSON.stringify({
            type: 'risu-image-generation-preset',
            data: {
                name: 'Imported',
                folderId: 'legacy-tag',
                settings: {
                    ...fallback,
                    sdProvider: 'comfyui',
                },
            },
        }))

        const preset = decodeImageGenerationPresetFile(data, fallback)

        expect(preset.name).toBe('Imported')
        expect(preset.settings.sdProvider).toBe('comfyui')
        expect(preset.tagIds).toEqual(['legacy-tag'])
    })

    it('rejects invalid imported preset containers with the caller message', () => {
        const state = legacyImageState()
        normalizeImageGenerationPresetState(state as never)
        const data = new TextEncoder().encode(JSON.stringify({ type: 'other' }))

        expect(() => decodeImageGenerationPresetFile(
            data,
            state.imageGenerationPresets![0].settings,
            'Invalid preset file',
        )).toThrow('Invalid preset file')
    })
})
