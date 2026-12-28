import { normalizeInlayFormat, normalizeInlayQuality, normalizeInlaySize } from '../media/inlayImageSettings.ts'
import { normalizeTrashRetentionDays } from '../trashRetention'
import { normalizeAllowedLocalUrls } from '../network/localNetwork'
import { remoteHypaModels, DEFAULT_HYPA_MODEL } from '../process/memory/embeddingModels'
import { additionalChatLoadPages, initialChatLoadPages } from '../chatLoadPages'
import { createHypaV3Preset, normalizeHypaV3Settings } from '../process/memory/hypav3Preset'
import { normalizeTranslatorPresetState } from '../translator/presets'
import { isSupportedTranslatorType } from '../translator/types'
import { applyModelPresetDefaults } from '../preset/dbDefaults'
import { clonePresetWithNewId } from '../preset/collection'
import { defaultHotkeys, defaultMobileGestures } from '../defaulthotkeys'
import { defaultCommandPaletteAppearance } from '../gui/commandPaletteAppearance'
import { DEFAULT_COMPOSER_MENU_HIDDEN } from '../composerMenuOrder'
import { normalizeMessageActions } from '../messageActions'
import { normalizeMenuKeys, normalizeSidebarMenuOrder } from '../sidebarMenuOrder'
import { normalizeSettingsMenuOrder } from '../settingsMenuOrder'
import {
  normalizeComfyConfig,
  normalizeImageGenerationPresetState,
  normalizeImageGenerationProvider,
} from '../imageGeneration/presets'
import { normalizeImageReferencePresetState } from '../imageGeneration/referencePresets'
import { normalizeTTSPresetState } from '../tts/presets'
import { normalizeGenerationCount } from '../process/automaticReroll'
import { OUTPUT_REPETITION_DISABLED } from '../process/request/repetitionDetector'
import { language } from '../../lang'
import { createEntityId } from '../id'
import type { Database } from './databaseTypes'
import { normalizePromptPresets } from './promptPresets'
import { normalizeThemeSettings, themePresetTemplate } from './themePresets'

// Only legacy fields read or removed by this migration need declarations here.
type LegacySettings = {
  playMessage?: boolean
  playMessageOnTranslateEnd?: boolean
  huggingfaceKey?: unknown
  inlayImageLossless?: boolean
  supaMemoryPrompt?: string
}

function normalizeSound(sound: string, enabled?: boolean) {
  if (enabled === undefined) return sound || 'silent'
  return enabled ? sound || 'default' : 'silent'
}

function migrateLegacySettings(data: Database & LegacySettings) {
  data.messageSound = normalizeSound(data.messageSound, data.playMessage)
  data.translateSound = normalizeSound(data.translateSound, data.playMessageOnTranslateEnd)
  data.inlayImageCompression ??= !data.inlayImageLossless
  const keepAlive: unknown = data.keepSessionAlive
  data.keepSessionAlive = keepAlive === true || keepAlive === 'sound' || keepAlive === 'pip'
  delete data.playMessage
  delete data.playMessageOnTranslateEnd
  delete data.inlayImageLossless
  delete data.huggingfaceKey
}

export function normalizePersonaSelection(data: Database): void {
  if (!Array.isArray(data.personas) || data.personas.length === 0) {
    data.personas = [
      {
        id: createEntityId(),
        name: data.username,
        personaPrompt: '',
        icon: data.userIcon,
        note: data.userNote,
        largePortrait: false,
      },
    ]
  }
  if (
    !Number.isInteger(data.selectedPersona) ||
    data.selectedPersona < 0 ||
    data.selectedPersona >= data.personas.length
  ) {
    data.selectedPersona = 0
  }
}

function applyMemoryDefaults(data: Database & LegacySettings) {
  data.voyageApiKey ??= ''
  data.supaMemoryKey ??= ''
  if (!(remoteHypaModels as readonly string[]).includes(data.hypaModel)) {
    data.hypaModel = data.voyageApiKey ? 'voyageContext3' : DEFAULT_HYPA_MODEL
  }
  data.hypaCustomSettings = {
    ...data.hypaCustomSettings,
    url: data.hypaCustomSettings?.url ?? '',
    key: data.hypaCustomSettings?.key ?? '',
    model: data.hypaCustomSettings?.model ?? '',
  }
  if (data.hypaV3Presets == null) {
    data.hypaV3Presets = [
      createHypaV3Preset('Default', {
        summarizationPrompt: data.supaMemoryPrompt || '',
        ...data.hypaV3Settings,
      }),
    ]
  } else {
    for (const [index, preset] of data.hypaV3Presets.entries()) {
      preset.name ||= `Preset ${index + 1}`
      preset.settings = normalizeHypaV3Settings(preset.settings)
    }
  }
  data.hypaV3PresetId ??= 0
}

function applyImageDefaults(data: Database) {
  data.sdProvider = normalizeImageGenerationProvider(data.sdProvider)
  data.NAIApiKey ??= ''
  data.NAIImgModel ??= 'nai-diffusion-4-5-full'
  data.NAIImgConfig ??= {
    width: 1024,
    height: 1024,
    sampler: 'k_euler_ancestral',
    noise_schedule: 'karras',
    steps: 28,
    scale: 5,
    cfg_rescale: 0,
    legacy_uc: false,
    variety_plus: false,
  }
  data.NAIImgConfig.legacy_uc ??= false
  data.novelai ??= {
    token: '',
    model: 'clio-v1',
  }
  data.imageCompression ??= true
  data.inlayImageLossy ??= true
  data.inlayImageSize = normalizeInlaySize(data.inlayImageSize)
  data.inlayImageFormat = normalizeInlayFormat(data.inlayImageFormat)
  data.inlayImageQuality = normalizeInlayQuality(data.inlayImageQuality)
  data.comfyUiUrl ??= 'http://localhost:8188'
  data.comfyConfig = normalizeComfyConfig(data.comfyConfig)
  data.imageApiKeyRefs ??= {}
  normalizeImageGenerationPresetState(data, {
    defaultName: language.imageGenerationPresetDefault,
    fallbackName: index => `${language.imageGenerationPresetNew} ${index + 1}`,
  })
  normalizeImageReferencePresetState(data, index => `${language.imageReferencePresetNew} ${index + 1}`)
  data.imageStylePresetId ??= ''
  data.imageStylePresetOrder ??= []
}

function applyTranslationDefaults(data: Database) {
  data.translator ??= ''
  data.autoTranslate ??= false
  data.autoTranslateLastOutputOnly ??= false
  if (!isSupportedTranslatorType(data.translatorType)) data.translatorType = 'bergamot'
  data.htmlTranslation ??= false
  data.translateBeforeHTMLFormatting ??= true
  data.combineTranslation ??= false
  data.translatorInputLanguage ??= 'auto'
  normalizeTranslatorPresetState(data)
  data.translationDialogPromptPresetId ??= data.translatorPresets[data.translatorPresetId].id
  data.useExperimentalGoogleTranslator ??= false
}

function applyAppearanceDefaults(data: Database) {
  normalizeThemeSettings(data)
  if (data.themePresets == null) {
    const preset = clonePresetWithNewId(themePresetTemplate)
    preset.name = 'Default'
    data.themePresets = [preset]
  }
  data.themePresetsId ??= 0
  const { customTextTheme } = themePresetTemplate
  data.customTextTheme ??= { ...customTextTheme }
  data.customTextTheme.FontColorQuote1 ??= customTextTheme.FontColorQuote1
  data.customTextTheme.FontColorQuote2 ??= customTextTheme.FontColorQuote2
  data.textScreenColor ??= themePresetTemplate.textScreenColor
  data.zoomsize ??= 100
  data.customBackground ??= ''
  data.globalCustomCSS ??= ''
  data.iconsize ??= 100
  if (data.standardChatWidth !== 'standard' && data.standardChatWidth !== 'wide' && data.standardChatWidth !== 'full') {
    data.standardChatWidth = 'standard'
  }
  data.waifuWidth ??= 100
  data.showFirstMessagePages ??= false
  data.classicMaxWidth ??= false
  data.colorSchemeName ??= 'default'
  data.textAreaSize ??= 0
  data.sideBarSize ??= 0
  data.textAreaTextSize ??= 0
  data.font ??= 'default'
  data.customFont ??= ''
  data.lineHeight ??= 1.25
  data.unformatQuotes ??= false
  data.customCSS ??= ''
  data.customQuotes ??= false
  data.customQuotesData ??= ['“', '”', '‘', '’']
  data.showSavingIcon ??= false
  data.glassOpacity ??= 75
  data.glassBlur ??= 8
  data.hideAllImages ??= false
  data.preloadChatImages ??= true
  data.stickyChatToolbar ??= false
}

function applyInputDefaults(data: Database) {
  data.sendKeyPC ??= 'enter'
  data.sendKeyMobile ??= 'ctrl-enter'
  data.enableBlockPartialEdit ??= false
  data.enableDragPartialEdit ??= false
  if (!Array.isArray(data.hotkeys)) {
    data.hotkeys = structuredClone(defaultHotkeys)
  } else {
    const existingActions = new Set(data.hotkeys.map(hotkey => hotkey.action))
    const missingHotkeys = defaultHotkeys.filter(hotkey => !existingActions.has(hotkey.action))
    if (missingHotkeys.length > 0) data.hotkeys.push(...structuredClone(missingHotkeys))
  }
  data.mobileGestures = { ...defaultMobileGestures, ...data.mobileGestures }
  data.commandPalette = { ...defaultCommandPaletteAppearance, ...data.commandPalette }
}

export function applyDatabaseDefaults(data: Database) {
  migrateLegacySettings(data)
  normalizePromptPresets(data)
  applyAppearanceDefaults(data)
  applyInputDefaults(data)
  applyMemoryDefaults(data)
  applyImageDefaults(data)
  applyTranslationDefaults(data)
  data.trashRetentionDays = normalizeTrashRetentionDays(data.trashRetentionDays)
  data.characters ??= []
  data.jailbreakToggle ??= false
  data.loreBookDepth ??= 5
  data.loreBookToken ??= 800
  data.disableGlobalLorebookRecursiveScanning ??= false
  data.username ??= 'User'
  data.userIcon ??= ''
  data.userNote ??= ''
  data.language ??= 'en'
  data.swipe ??= true
  data.personaPrompt ??= ''
  normalizePersonaSelection(data)
  data.plugins ??= []
  data.allowedLocalUrls = normalizeAllowedLocalUrls(data.allowedLocalUrls)
  data.pluginCustomStorage ??= {}
  data.modules ??= []
  data.enabledModules ??= []
  data.personaEnabledModules ??= {}
  data.additionalParams ??= []
  data.globalChatVariables ??= {}
  data.moduleModelBindings ??= {}
  data.disableToggleBinding ??= false
  data.messageSoundVolume ??= 100
  data.translateSoundVolume ??= 100
  data.customSounds ??= []
  data.ttsEnabled ??= false
  data.ttsAutoSpeech ??= false
  data.ttsReadOnlyQuoted ??= false
  data.ttsVolume ??= 100
  normalizeTTSPresetState(data, {
    defaultName: language.ttsPresetDefault,
    fallbackName: index => `${language.ttsPresetNew} ${index + 1}`,
  })
  data.requestRetrys ??= 2
  data.outputRepetitionLimit ??= OUTPUT_REPETITION_DISABLED
  data.privacyGuardIdleLockMinutes ??= 10
  data.useSayNothing ??= true
  data.confirmReroll ??= true
  data.confirmMessageDelete ??= true
  data.showPreviousChatSwipeButtons ??= false
  data.showRequestStatus ??= true
  data.genTime = normalizeGenerationCount(data.genTime)
  data.statics ??= {
    messages: 0,
    imports: 0,
  }
  data.seperateParametersEnabled ??= false
  data.seperateParameters ??= {
    memory: {},
    emotion: {},
    translate: {},
    otherAx: {},
    overrides: {},
  }
  data.seperateParameters.overrides ??= {}
  data.assetMaxDifference ??= 4
  data.hidePublicStats ??= true
  data.banCharacterset ??= []
  data.returnCSSError ??= true
  data.useLegacyCBS ??= false
  data.seperateModelsForAxModels ??= false
  data.seperateModels ??= { memory: '', emotion: '', translate: '', otherAx: '' }
  data.authRefreshes ??= []
  data.rememberToolUsage ??= true
  data.simplifiedToolUse ??= false
  data.showModelInSidebar ??= true
  data.showPresetInSidebar ??= true
  data.showPersonaInSidebar ??= true
  data.showModuleSidebar ??= true
  data.disableMobileBackNavigation ??= false
  data.autoScrollToNewMessage ??= true
  data.alwaysScrollToNewMessage ??= false
  data.newMessageButtonStyle ??= 'bottom-center'
  data.echoMessage ??= 'Echo Message'
  data.echoDelay ??= 0
  data.createFolderOnBranch ??= true
  data.hamburgerButtonBottom ??= false
  data.sidebarMenuOrder = normalizeSidebarMenuOrder(data.sidebarMenuOrder)
  data.sidebarMenuHidden = normalizeMenuKeys(data.sidebarMenuHidden)
  data.settingsMenuOrder = normalizeSettingsMenuOrder(data.settingsMenuOrder)
  data.composerMenuOrder = normalizeMenuKeys(data.composerMenuOrder)
  data.composerMenuHidden = normalizeMenuKeys(data.composerMenuHidden ?? DEFAULT_COMPOSER_MENU_HIDDEN)
  data.messageActions = normalizeMessageActions(data.messageActions)
  data.blockedRealmCreators ??= []
  data.blockedRealmCharacters ??= []
  data.serverDriveShortcuts = Array.isArray(data.serverDriveShortcuts)
    ? [...new Set(data.serverDriveShortcuts.filter(path => typeof path === 'string' && path !== ''))]
    : []
  data.sidebarMenuPluginOwners ??= {}
  data.hideLeftBarCollapseButton ??= false
  data.scrollButtonType ??= 'four'
  data.hideRecentChats ??= false
  data.autoCleanAssets ??= false
  data.keiClipboard ??= true
  data.showInputActionBar ??= true
  data.chatLoadInitialPages = initialChatLoadPages(data.chatLoadInitialPages)
  data.chatLoadAdditionalPages = additionalChatLoadPages(data.chatLoadAdditionalPages)
  data.fixedChatTextarea ??= true
  applyModelPresetDefaults(data)
  data.translationDialogModelPresetId ??= data.defaultModelBinding?.aux?.translate ?? ''
  data.translationDialogClearAfterConfirm ??= false
}
