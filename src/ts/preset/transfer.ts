import { Buffer } from 'buffer'
import { language } from 'src/lang'
import { withExportColorSchemes } from '../../../server/utils/colorScheme.js'
import { alertError, notifySuccess } from '../alert.svelte'
import { forageStorage, readImage, saveAsset } from '../globalApi.svelte'
import { createEntityId } from '../id'
import {
    appendImageGenerationPreset,
    decodeImageGenerationPresetFile,
    encodeImageGenerationPresetFile,
} from '../imageGeneration/presets'
import { appendNAIReferencePreset, normalizeNAIReferencePreset } from '../imageGeneration/referencePresets'
import {
    createImageStylePreset,
    listImageStylePresets,
    parseImageStylePresetContent,
} from '../imageGeneration/stylePresets'
import { createHypaV3Preset } from '../process/memory/hypav3Preset'
import { resolveChatMaxResponseTokens } from '../process/request/modelPresetBinding'
import {
    type Database,
    getCurrentChat,
    getDatabase,
    saveCurrentPreset,
    saveCurrentThemePreset,
} from '../storage/database.svelte'
import {
    appendTranslatorPreset,
    decodeTranslatorPresetFile,
    encodeTranslatorPresetFile,
    getTranslatorPresetDownloadName,
} from '../translator/presets'
import { selectMultipleImportFiles, selectSingleImportFile } from '../util'
import { appendPresetItem } from './collection'
import { exportPresetFile } from './export'
import { type PresetImportFile, readPromptPresetFiles, readThemePresetFile } from './presetFiles'
import { normalizeTagIds } from './tags'
import { cloneChatValue } from '../storage/chatWorkingCopy'

type PresetFileData = Parameters<typeof exportPresetFile>[1]

interface PresetTransfer<Snapshot, Imported> {
    // Capture before any await so later edits can't leak into the exported file; db items are $state proxies.
    snapshot(db: Database, index: number): Snapshot | undefined
    fileName(preset: Snapshot): string
    encode(preset: Snapshot): PresetFileData
    import(db: Database, files: PresetImportFile[]): Promise<Imported>
    multipleFiles?: boolean
}

function defineTransfer<Snapshot, Imported>(transfer: PresetTransfer<Snapshot, Imported>) {
    return transfer
}

function readJson(file: PresetImportFile): Record<string, unknown> & { data?: Record<string, unknown> } {
    return JSON.parse(Buffer.from(file.data).toString('utf-8'))
}

function invalidPresetFile(): Error {
    return new Error(language.invalidPresetFile)
}

const IMAGE_REFERENCE_FILE_TYPE = 'risu-image-reference-preset'
const IMAGE_STYLE_FILE_TYPE = 'risu-image-style-preset'

const presetTransfers = {
    theme: defineTransfer({
        snapshot(db, index) {
            if (!db.themePresets[index]) return undefined
            const copy = { ...db, themePresets: [...db.themePresets] }
            saveCurrentThemePreset(copy)
            const preset = withExportColorSchemes(cloneChatValue(copy.themePresets[index]))
            preset.customBackground = ''
            // PocketRisu still reads the width under its pre-rename key.
            return { ...preset, nodeOnlyStandardChatWidth: preset.standardChatWidth }
        },
        fileName: preset => `${preset.name}_theme.json`,
        encode: preset => forageStorage.encodeFile('json', preset),
        async import(db, [file]) {
            const preset = await readThemePresetFile(file)
            db.themePresets = appendPresetItem(db.themePresets, preset).items
            return preset
        },
    }),

    prompt: defineTransfer({
        snapshot(db, index) {
            if (!db.botPresets[index]) return undefined
            saveCurrentPreset()
            return cloneChatValue(db.botPresets[index])
        },
        fileName: preset => `${preset.name}_preset.risup`,
        encode: preset => forageStorage.encodeFile('preset', preset),
        async import(db, files) {
            const preset = await readPromptPresetFiles(files)
            db.botPresets = appendPresetItem(db.botPresets ?? [], preset).items
            return preset
        },
        multipleFiles: true,
    }),

    toggle: defineTransfer({
        snapshot(db, index) {
            const preset = db.togglePresets?.[index]
            return (
                preset &&
                cloneChatValue({ name: preset.name, values: preset.values, promptPresetName: preset.promptPresetName })
            )
        },
        fileName: preset => `${preset.name}_toggle.json`,
        encode: preset => JSON.stringify(preset, null, 2),
        async import(db, [file]) {
            const data = readJson(file)
            if (
                typeof data?.name !== 'string' ||
                !data.values ||
                typeof data.values !== 'object' ||
                Array.isArray(data.values)
            ) {
                throw invalidPresetFile()
            }
            const preset = {
                name: data.name,
                values: Object.fromEntries(
                    Object.entries(data.values).filter(([, value]) => typeof value === 'string'),
                ) as Record<string, string>,
                promptPresetName: typeof data.promptPresetName === 'string' ? data.promptPresetName : undefined,
            }
            db.togglePresets = [...(db.togglePresets ?? []), preset]
            return preset
        },
    }),

    translator: defineTransfer({
        snapshot(db, index) {
            const preset = db.translatorPresets[index]
            return (
                preset && {
                    preset: cloneChatValue(preset),
                    maxResponse: resolveChatMaxResponseTokens(getCurrentChat(), 'translate'),
                }
            )
        },
        fileName: ({ preset }) => getTranslatorPresetDownloadName(preset.name),
        encode: ({ preset, maxResponse }) => encodeTranslatorPresetFile(preset, maxResponse),
        async import(db, [file]) {
            const preset = await decodeTranslatorPresetFile(file.data)
            appendTranslatorPreset(db, preset)
            return preset
        },
    }),

    hypaV3: defineTransfer({
        snapshot: (db, index) => db.hypaV3Presets[index] && cloneChatValue(db.hypaV3Presets[index]),
        fileName: preset => `hypaV3_export_${preset.name}.json`,
        encode: preset => JSON.stringify({ type: 'risu', ver: 1, data: preset }),
        async import(db, [file]) {
            const container = readJson(file)
            if (container?.type !== 'risu' || !container.data) throw invalidPresetFile()
            const preset = createHypaV3Preset(
                (typeof container.data.name === 'string' && container.data.name) || 'Imported Preset',
                (typeof container.data.settings === 'object' && container.data.settings) || {},
            )
            preset.tagIds = normalizeTagIds(container.data.tagIds ?? container.data.folderId)
            const result = appendPresetItem(db.hypaV3Presets, preset)
            db.hypaV3Presets = result.items
            db.hypaV3PresetId = result.selectedIndex
            return preset
        },
    }),

    imageGeneration: defineTransfer({
        snapshot: (db, index) => db.imageGenerationPresets[index] && cloneChatValue(db.imageGenerationPresets[index]),
        fileName: preset => `${preset.name}_image_generation.json`,
        encode: preset => encodeImageGenerationPresetFile(preset),
        async import(db, [file]) {
            const current = db.imageGenerationPresets[db.imageGenerationPresetId] ?? db.imageGenerationPresets[0]
            const preset = decodeImageGenerationPresetFile(file.data, current.settings, language.invalidPresetFile)
            appendImageGenerationPreset(db, preset)
            return preset
        },
    }),

    imageReference: defineTransfer({
        snapshot(db, index) {
            const preset = db.imageReferencePresets[index]
            if (!preset) return undefined
            const { id: _id, ...rest } = cloneChatValue(preset)
            return rest
        },
        fileName: preset => `${preset.name}_image_reference.json`,
        // reference images are local assets, so the file carries their bytes instead of the asset path
        async encode(preset) {
            const preciseReferences = await Promise.all(
                preset.preciseReferences.map(async ({ image, ...reference }) => {
                    if (!image) return reference
                    const bytes = await readImage(image)
                    if (!bytes) throw new Error(`Reference image not found: ${image}`)
                    return {
                        ...reference,
                        imageData: Buffer.from(bytes).toString('base64'),
                        imageName: image.split('/').at(-1),
                    }
                }),
            )
            return JSON.stringify({ type: IMAGE_REFERENCE_FILE_TYPE, data: { ...preset, preciseReferences } }, null, 2)
        },
        async import(db, [file]) {
            const container = readJson(file)
            const data = container?.data
            if (
                container?.type !== IMAGE_REFERENCE_FILE_TYPE ||
                !data ||
                typeof data !== 'object' ||
                Array.isArray(data)
            ) {
                throw invalidPresetFile()
            }
            const preciseReferences = await Promise.all(
                (Array.isArray(data.preciseReferences) ? data.preciseReferences : []).map(
                    async ({ imageData, imageName, ...reference }) =>
                        typeof imageData === 'string'
                            ? {
                                  ...reference,
                                  image: await saveAsset(
                                      new Uint8Array(Buffer.from(imageData, 'base64')),
                                      '',
                                      imageName ?? '',
                                  ),
                              }
                            : reference,
                ),
            )
            const preset = normalizeNAIReferencePreset(
                { ...data, preciseReferences },
                language.imageReferencePresetNew,
            )!
            preset.id = createEntityId()
            appendNAIReferencePreset(db, preset)
            return preset
        },
    }),

    imageStyle: defineTransfer({
        snapshot(db, index) {
            const entry = listImageStylePresets(db)[index]
            return entry && { name: entry.name, content: entry.content }
        },
        fileName: preset => `${preset.name}_image_style.json`,
        encode: preset => JSON.stringify({ type: IMAGE_STYLE_FILE_TYPE, data: preset }, null, 2),
        async import(db, [file]) {
            const container = readJson(file)
            const { name, content } = container?.data ?? {}
            if (
                container?.type !== IMAGE_STYLE_FILE_TYPE ||
                typeof name !== 'string' ||
                !name.trim() ||
                typeof content !== 'string' ||
                !/\[(Positive|Negative)\]/i.test(content)
            ) {
                throw invalidPresetFile()
            }
            const { positive, negative, imageGenerationPresetId, preamble } = parseImageStylePresetContent(content)
            const created = createImageStylePreset(db, name, positive, negative, { imageGenerationPresetId, preamble })
            db.imageStylePresetOrder = [...db.imageStylePresetOrder.filter(id => id !== created.id), created.id]
            db.modules = [...db.modules]
            return created
        },
    }),
}

export type PresetTransferKind = keyof typeof presetTransfers
type ImportedPreset<Kind extends PresetTransferKind> = Awaited<ReturnType<(typeof presetTransfers)[Kind]['import']>>

export async function exportPreset(kind: PresetTransferKind, index: number): Promise<void> {
    const transfer: PresetTransfer<unknown, unknown> = presetTransfers[kind]
    try {
        const preset = transfer.snapshot(getDatabase(), index)
        if (preset === undefined) return
        await exportPresetFile(transfer.fileName(preset), transfer.encode(preset))
    } catch (error) {
        alertError(error)
    }
}

export async function importPresets<Kind extends PresetTransferKind>(
    kind: Kind,
    files?: PresetImportFile[],
): Promise<ImportedPreset<Kind> | undefined> {
    const transfer: PresetTransfer<unknown, ImportedPreset<Kind>> = presetTransfers[kind] as never
    try {
        files ??= transfer.multipleFiles
            ? await selectMultipleImportFiles()
            : [await selectSingleImportFile()].filter(file => file !== null)
        if (files.length === 0) return undefined
        const preset = await transfer.import(getDatabase(), files)
        notifySuccess(language.successImport)
        return preset
    } catch (error) {
        alertError(error)
        return undefined
    }
}
