import { isImageOrientation, type ImageOrientation } from './orientation.ts'

export interface NAICharacterPrompt {
    prompt: string
    negative?: string
    x?: number
    y?: number
}

export interface NAICharacterOptions {
    characters?: NAICharacterPrompt[]
    use_coords?: boolean
}

export interface ImageGenerationOptions extends NAICharacterOptions {
    orientation?: ImageOrientation
    name?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

// Structured Lua coordinates use (0, 0) for automatic placement, independently of the text grid.
function normalizeNAICoordinate(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(0.9, Math.max(0, value)) : 0
}

export function parseImageGenerationOptions(value: unknown): ImageGenerationOptions {
    if (value === undefined || value === null) return {}
    if (!isRecord(value)) throw new Error('Image options must be a table')
    const result: ImageGenerationOptions = {}
    if (value.orientation !== undefined) {
        if (!isImageOrientation(value.orientation)) {
            throw new Error('Image orientation must be landscape or portrait, received ' + String(value.orientation))
        }
        result.orientation = value.orientation
    }
    if (value.name !== undefined) {
        if (typeof value.name !== 'string') throw new Error('Image name must be a string')
        result.name = value.name
    }
    if (typeof value.use_coords === 'boolean') result.use_coords = value.use_coords
    if (value.characters !== undefined) {
        // Wasmoon converts an empty Lua table to {}, and sparse/mixed tables to non-empty objects.
        const list = isRecord(value.characters) && Object.keys(value.characters).length === 0 ? [] : value.characters
        if (
            !Array.isArray(list) ||
            Object.keys(list).length !== list.length ||
            !Object.keys(list).every((key, index) => key === String(index))
        ) {
            throw new Error('Image characters must be a list with no gaps or named keys')
        }
        result.characters = list.map(character => {
            if (
                !isRecord(character) ||
                typeof character.prompt !== 'string' ||
                (character.negative !== undefined && typeof character.negative !== 'string')
            ) {
                throw new Error('Image characters must contain string prompts and optional string negatives')
            }
            return {
                prompt: character.prompt,
                ...(typeof character.negative === 'string' ? { negative: character.negative } : {}),
                x: normalizeNAICoordinate(character.x),
                y: normalizeNAICoordinate(character.y),
            }
        })
    }
    return result
}
