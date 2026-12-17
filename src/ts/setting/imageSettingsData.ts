import { language } from 'src/lang'
import { getNAIImageBaseModel, getNAIImageFixedSettings, NAI_V5_FULL_MODELS } from '../imageGeneration/novelaiEffort'
import type { NAIImageCoreSettings } from '../imageGeneration/presets'
import type { Database } from '../storage/database.svelte'
import { wideNumber } from './boundSetting'
import type { SettingContext, SettingItem, SettingMeta } from './types'

type ImageSettings = Database['imageGenerationPresets'][number]['settings']

export const imagePresetSettings = (db: Database) => db.imageGenerationPresets?.[db.imageGenerationPresetId]?.settings

const core = ({ target }: SettingContext) => target as NAIImageCoreSettings
const provider =
  (name: ImageSettings['sdProvider'], models?: string[]) =>
  ({ target }: SettingContext) => {
    const settings = target as ImageSettings | undefined
    return settings?.sdProvider === name && (!models || models.includes(settings.NAIImgModel))
  }
const naiV4Models = ['nai-diffusion-4-full', 'nai-diffusion-4-curated-preview']

// Shared with the image generation preset editor.
export const naiImageCoreItems: (SettingItem | SettingMeta)[] = [
  {
    id: 'image.effort',
    labelKey: 'imageSettings.effort',
    description: ctx =>
      getNAIImageFixedSettings(core(ctx).NAIImgModel)
        ? `${language.imageSettings.effortHint} ${language.imageSettings.mediumEffortHint}`
        : language.imageSettings.effortHint,
    condition: ctx => getNAIImageBaseModel(core(ctx).NAIImgModel) === NAI_V5_FULL_MODELS.high,
  },
  { id: 'image.resolution', labelKey: 'imageSettings.resolution', helpKey: 'naiResolution' },
  {
    id: 'image.width',
    type: 'number',
    labelKey: 'imageSettings.width',
    helpKey: 'naiWidth',
    bindPath: 'NAIImgConfig.width',
    condition: ctx => core(ctx).NAIImgSizePreset === 'custom',
    options: { ...wideNumber, min: 0, max: 2048 },
  },
  {
    id: 'image.height',
    type: 'number',
    labelKey: 'imageSettings.height',
    helpKey: 'naiHeight',
    bindPath: 'NAIImgConfig.height',
    condition: ctx => core(ctx).NAIImgSizePreset === 'custom',
    options: { ...wideNumber, min: 0, max: 2048 },
  },
  { id: 'image.sampler', labelKey: 'imageSettings.sampler', helpKey: 'naiSampler' },
  {
    id: 'image.noiseSchedule',
    type: 'select',
    labelKey: 'imageSettings.noiseSchedule',
    helpKey: 'naiNoiseSchedule',
    bindPath: 'NAIImgConfig.noise_schedule',
    options: {
      selectOptions: ['native', 'karras', 'exponential', 'polyexponential'].map(value => ({ value, label: value })),
    },
  },
  { id: 'image.steps', labelKey: 'imageSettings.steps', helpKey: 'naiSteps' },
  {
    id: 'image.cfgScale',
    type: 'slider',
    labelKey: 'imageSettings.cfgScale',
    helpKey: 'naiCFG',
    bindPath: 'NAIImgConfig.scale',
    options: { min: 1, max: 10, step: 0.1, fixed: 1 },
  },
  { id: 'image.cfgRescale', labelKey: 'imageSettings.cfgRescale', helpKey: 'naiCFGRescale' },
]

// Bound to the active preset's settings.
export const imageItems: (SettingItem | SettingMeta)[] = [
  { id: 'image.preset', labelKey: 'imageGenerationPreset' },
  { id: 'image.stylePreset', labelKey: 'imageStylePreset' },
  {
    id: 'image.provider',
    type: 'select',
    label: () => `${language.imageGeneration} ${language.provider}`,
    helpKey: 'sdProvider',
    bindPath: 'sdProvider',
    options: {
      selectOptions: [
        { value: '', labelKey: 'none' },
        { value: 'novelai', label: 'Novel AI' },
        { value: 'comfyui', label: 'ComfyUI' },
      ],
    },
  },
  {
    id: 'image.animaArtistTagCompatibility',
    type: 'check',
    labelKey: 'imageSettings.animaArtistTagCompatibility',
    helpKey: 'animaArtistTagCompatibility',
    bindPath: 'animaArtistTagCompatibility',
  },
  { id: 'image.novelaiKey', labelKey: 'novelAIApiKey', helpKey: 'novelaiToken', condition: provider('novelai') },
  { id: 'image.novelaiModel', labelKey: 'model', helpKey: 'naiModel', condition: provider('novelai') },
  ...naiImageCoreItems.map(item => ({
    ...item,
    condition: (ctx: SettingContext) => provider('novelai')(ctx) && (item.condition?.(ctx) ?? true),
  })),
  {
    id: 'image.varietyPlus',
    type: 'check',
    labelKey: 'imageSettings.varietyPlus',
    helpKey: 'naiVarietyPlus',
    bindPath: 'NAIImgConfig.variety_plus',
    condition: provider('novelai', ['nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated', ...naiV4Models]),
  },
  {
    id: 'image.legacyUc',
    type: 'check',
    labelKey: 'imageSettings.useLegacyUc',
    helpKey: 'naiLegacyUC',
    bindPath: 'NAIImgConfig.legacy_uc',
    condition: provider('novelai', naiV4Models),
  },
  {
    id: 'image.comfyUrl',
    type: 'text',
    label: () => `ComfyUI ${language.providerURL}`,
    helpKey: 'comfyUrl',
    bindPath: 'comfyUiUrl',
    condition: provider('comfyui'),
    options: { placeholder: 'http://127.0.0.1:8188' },
  },
  {
    id: 'image.comfyTimeout',
    type: 'number',
    labelKey: 'imageSettings.comfyTimeout',
    helpKey: 'comfyTimeout',
    bindPath: 'comfyConfig.timeout',
    condition: provider('comfyui'),
    options: { ...wideNumber, min: 1, max: 120 },
  },
  {
    id: 'image.comfyWorkflow',
    type: 'textarea',
    labelKey: 'imageSettings.workflow',
    helpKey: 'comfyWorkflow',
    bindPath: 'comfyConfig.workflow',
    condition: provider('comfyui'),
  },
  { id: 'image.importWorkflow', labelKey: 'imageSettings.importWorkflow', condition: provider('comfyui') },
]

// Bound to the reference preset selected on the page.
export const imageReferenceItems: (SettingItem | SettingMeta)[] = [
  { id: 'imageReference.preset', labelKey: 'imageReferencePreset', helpKey: 'imageReferencePreset' },
  {
    id: 'imageReference.kind',
    type: 'select',
    labelKey: 'imageSettings.referenceKind',
    helpKey: 'naiImageReference',
    bindPath: 'mode',
    condition: ({ target }) => !!target,
    options: {
      selectOptions: [
        { value: 'reference', labelKey: 'imageSettings.characterReference' },
        { value: 'vibe', labelKey: 'imageSettings.vibeTransfer' },
      ],
    },
  },
]
