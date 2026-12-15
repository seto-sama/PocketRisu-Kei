import { normalizeInlayExt } from '../../../shared/inlayTypes.mjs'

export interface ImagePresetMetadata {
    tagBundleNames: string[]
    sceneName: string
}

export type InlayAssetMeta = {
    createdAt: number
    updatedAt: number
    charId?: string
    chatId?: string
    imageGeneration?: {
        prompt: string
        negativePrompt: string
        seed?: number
        preset?: ImagePresetMetadata
    }
}

export type InlayInfo = {
    ext: string
    name: string
    type: 'image' | 'video' | 'audio'
    height?: number
    width?: number
    meta?: InlayAssetMeta
}

export function normalizeInlayMeta(value: unknown): InlayAssetMeta | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const raw = value as Partial<InlayAssetMeta>
    const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : 0
    const generation = raw.imageGeneration
    const preset = generation?.preset
    const imageGeneration =
        typeof generation?.prompt === 'string' && typeof generation.negativePrompt === 'string'
            ? {
                  prompt: generation.prompt,
                  negativePrompt: generation.negativePrompt,
                  seed:
                      typeof generation.seed === 'number' && Number.isFinite(generation.seed)
                          ? generation.seed
                          : undefined,
                  preset:
                      typeof preset?.sceneName === 'string' &&
                      Array.isArray(preset.tagBundleNames) &&
                      preset.tagBundleNames.every(name => typeof name === 'string')
                          ? { tagBundleNames: preset.tagBundleNames, sceneName: preset.sceneName }
                          : undefined,
              }
            : undefined
    return {
        createdAt,
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : createdAt,
        charId: typeof raw.charId === 'string' ? raw.charId : undefined,
        chatId: typeof raw.chatId === 'string' ? raw.chatId : undefined,
        imageGeneration,
    }
}

export function normalizeInlayInfo(id: string, value: unknown) {
    const info = value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
    const meta = normalizeInlayMeta(info?.meta)
    return {
        ext: normalizeInlayExt(info?.ext),
        name: typeof info?.name === 'string' ? info.name : id,
        type: typeof info?.type === 'string' ? info.type : 'image',
        height: typeof info?.height === 'number' ? info.height : undefined,
        width: typeof info?.width === 'number' ? info.width : undefined,
        ...(meta ? { meta } : {}),
    }
}
