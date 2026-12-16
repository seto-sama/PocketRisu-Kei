import { describe, expect, it } from 'vitest'
import {
    getEnabledNAIReferencePresetIds,
    resolveNAIReferencePresets,
    type NAIReferencePreset,
} from './novelaiReference'
import { normalizeImageReferencePresetState, type ImageReferencePresetDatabase } from './referencePresets'

describe('image reference presets', () => {
    it('caps saved presets at 16 references and drops stale enabled ids', () => {
        const state = {
            imageReferencePresets: [
                {
                    id: 'many',
                    mode: 'other',
                    preciseReferences: Array.from({ length: 17 }, () => ({
                        id: 'same',
                        type: 'style',
                        strength: 1,
                        fidelity: 1,
                    })),
                },
            ],
            imageReferencePresetIds: ['many', 'deleted', 'many'],
        } as unknown as ImageReferencePresetDatabase

        normalizeImageReferencePresetState(state, index => `Ref ${index}`)

        const [preset] = state.imageReferencePresets
        expect(preset).toMatchObject({ name: 'Ref 0', mode: 'reference', vibeReferences: [] })
        expect(preset.preciseReferences).toHaveLength(16)
        expect(new Set(preset.preciseReferences.map(reference => reference.id)).size).toBe(16)
        expect(state.imageReferencePresetIds).toEqual(['many'])
    })
})

describe('resolving enabled reference presets', () => {
    const precise = (id: string, count = 1): NAIReferencePreset => ({
        id,
        name: id,
        mode: 'reference',
        vibeReferences: [],
        preciseReferences: Array.from({ length: count }, (_, index) => ({
            id: `${id}-${index}`,
            image: `assets/${id}.png`,
            type: 'style',
            strength: 1,
            fidelity: 1,
        })),
    })
    const vibe = (id: string, model: string): NAIReferencePreset => ({
        id,
        name: id,
        mode: 'vibe',
        preciseReferences: [],
        vibeReferences: [
            {
                id,
                strength: 1,
                data: {
                    identifier: 'novelai-vibe-transfer',
                    version: 1,
                    type: 'encoding',
                    id,
                    name: id,
                    image: '',
                    thumbnail: '',
                    createdAt: 0,
                    encodings: { [model]: { a: { encoding: id, params: { information_extracted: 1 } } } },
                    importInfo: { model, information_extracted: 1, strength: 1 },
                },
            },
        ],
    })

    it('applies global presets before chat presets, deduplicates them and skips ones exceeding the total limit', () => {
        const presets = [precise('global', 10), precise('too-many', 7), precise('chat', 6)]
        const ids = getEnabledNAIReferencePresetIds(['global'], ['too-many', 'global', 'chat'])
        expect(ids).toEqual(['global', 'too-many', 'chat'])

        const resolved = resolveNAIReferencePresets(presets, ids, 'nai-diffusion-5-full')

        expect(resolved.appliedIds).toEqual(['global', 'chat'])
        expect(resolved.count).toBe(16)
        expect(resolved.preciseReferences).toEqual([...presets[0].preciseReferences, ...presets[2].preciseReferences])
    })

    it('uses the first configured preset to choose the mode and excludes conflicting modes', () => {
        const empty = precise('empty')
        delete empty.preciseReferences[0].image
        const presets = [empty, vibe('vibe', 'v4-5full'), precise('precise')]

        const resolved = resolveNAIReferencePresets(presets, ['empty', 'vibe', 'precise'], 'nai-diffusion-4-5-full')

        expect(resolved).toMatchObject({
            mode: 'vibe',
            appliedIds: ['vibe'],
            preciseReferences: [],
            vibeReferences: presets[1].vibeReferences,
        })
    })

    it.each(['nai-diffusion-4-5-full', 'nai-diffusion-5-full'])(
        'skips incompatible vibes without blocking precise references for %s',
        model => {
            const presets = [vibe('v4-only', 'v4full'), precise('style', 10)]

            const resolved = resolveNAIReferencePresets(presets, ['v4-only', 'style'], model)

            expect(resolved).toMatchObject({ mode: 'reference', appliedIds: ['style'], count: 10 })
        },
    )

    it('returns no references for a model that supports neither mode', () => {
        const presets = [vibe('vibe', 'v4full'), precise('style')]

        expect(resolveNAIReferencePresets(presets, ['vibe', 'style'], 'nai-diffusion-3')).toMatchObject({
            preciseReferences: [],
            vibeReferences: [],
            appliedIds: [],
            count: 0,
        })
    })
})
