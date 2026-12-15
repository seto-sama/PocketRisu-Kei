import type { RisuPlugin } from '../plugins/plugins.svelte'
import type { ColorScheme } from '../gui/colorscheme'
import type { TextThemeColors } from '../gui/textTheme'
import type { PromptItem, PromptSettings } from '../process/prompt'
import type { HypaV3Settings, HypaV3Preset } from '../process/memory/hypav3'
import type { ApiKeyPoolEntry, ModelBindingSet, ModelPreset, RegistryCache } from '../preset/types'
import type { RealmMuteEntry } from '../realmMute'
import type { NAIReferencePreset } from '../imageGeneration/novelaiReference'
import type { RisuModule } from '../process/modules'
import type { LLMFlags } from '../model/types'
import type { HypaModel } from '../process/memory/embeddingModels'
import type { TranslatorPreset } from '../translator/presets'
import type { TranslatorType } from '../translator/types'
import type { Hotkey, MobileGestures } from '../defaulthotkeys'
import type { ImageGenerationPreset } from '../imageGeneration/presets'
import type { TTSPreset } from '../tts/presets'
import type { PresetTag, PresetTagFields } from '../preset/tags'
import type { character, customscript, folder } from './chatTypes'

export interface TogglePreset {
    name: string
    values: Record<string, string>
    promptPresetName?: string
}

export interface RisuPersona extends PresetTagFields {
    personaPrompt: string
    name: string
    icon: string
    largePortrait?: boolean
    id: string
    note?: string
    embeddedModule?: RisuModule
}

export type TTSApiKeyProvider = 'elevenlabs' | 'fishspeech'

// databaseLegacy.md lists additional fields declared by RisuAI and PocketRisu.
export interface Database {
    characters: character[]
    mainPrompt: string
    jailbreak: string
    globalNote: string
    temperature: number
    maxContext: number
    maxResponse: number
    frequencyPenalty: number
    PresensePenalty: number
    formatingOrder: FormatingOrderItem[]
    jailbreakToggle: boolean
    loreBookDepth: number
    loreBookToken: number
    disableGlobalLorebookRecursiveScanning: boolean
    username: string
    userIcon: string
    userNote: string
    language: string
    translator: string
    plugins: RisuPlugin[]
    currentPluginProvider: string
    zoomsize: number
    hiddenCharacterIds?: string[]
    trashRetentionDays: number
    customBackground: string
    globalCustomCSS: string
    autoTranslate: boolean
    messageSound: string
    messageSoundVolume: number
    translateSound: string
    translateSoundVolume: number
    /** Upload IDs identify list entries even when identical files share an asset path. */
    customSounds: { id: string; name: string; path: string }[]
    iconsize: number
    theme: string
    standardChatWidth: 'standard' | 'wide' | 'full'
    formatversion: number
    waifuWidth: number
    botPresets: botPreset[]
    promptPresetTags?: PresetTag[]
    bookmarkTags?: PresetTag[]
    activePromptPresetId: string
    themePresets: themePreset[]
    themePresetTags?: PresetTag[]
    themePresetsId: number
    togglePresets?: TogglePreset[]
    sdProvider: string
    NAIApiKey: string
    NAIImgModel: string
    NAIImgConfig: NAIImgConfig
    ttsEnabled?: boolean
    ttsAutoSpeech?: boolean
    ttsReadOnlyQuoted?: boolean
    ttsVolume?: number
    ttsPresets: TTSPreset[]
    ttsPresetId: number
    imageApiKeyRefs?: Partial<Record<'novelai', string>>
    imageGenerationPresets: ImageGenerationPreset[]
    imageGenerationPresetTags?: PresetTag[]
    imageGenerationPresetId: number
    imageReferencePresets: NAIReferencePreset[]
    imageReferencePresetTags?: PresetTag[]
    imageReferencePresetIds: string[]
    imageStylePresetId: string
    imageStylePresetTags: PresetTag[]
    imageStylePresetTagBindings: Record<string, string[]>
    imageStylePresetOrder: string[]
    bias: [string, number][]
    swipe: boolean
    confirmReroll: boolean
    confirmMessageDelete: boolean
    textTheme: string
    customTextTheme: TextThemeColors
    requestRetrys: number
    outputRepetitionLimit: number
    useSayNothing: boolean
    useStreaming: boolean
    voyageApiKey: string
    supaMemoryKey: string
    textScreenColor?: string
    textBorder?: boolean
    textBorderColor?: string
    characterOrder: (string | folder)[]
    novelai: {
        token: string
        model: string
    }
    sendWithEnter: boolean
    sendKeyPC: 'enter' | 'ctrl-enter' | 'shift-enter' | 'button'
    sendKeyMobile: 'enter' | 'ctrl-enter' | 'shift-enter' | 'button'
    fixedChatTextarea: boolean
    clickToEdit: boolean
    enableBlockPartialEdit: boolean
    enableDragPartialEdit: boolean
    imageCompression: boolean
    inlayImageCompression: boolean
    inlayImageSize: '1k' | '2k' | '4k' | 'original'
    inlayImageFormat: 'webp' | 'png'
    inlayImageLossy: boolean
    inlayImageQuality: number
    classicMaxWidth: boolean
    useAdditionalAssetsPreview: boolean
    memoryAlgorithmType: string
    personaPrompt: string
    selectedPersona: number
    personas: RisuPersona[]
    personaTags?: PresetTag[]
    assetWidth: number
    animationDurationMultiplier: number
    botSettingAtStart: false
    blockedRealmCreators: RealmMuteEntry[]
    blockedRealmCharacters: RealmMuteEntry[]
    hideRealm: boolean
    hidePublicStats: boolean
    colorScheme: ColorScheme
    colorSchemeName: string
    promptTemplate: PromptItem[]
    hypaModel: HypaModel
    showMenuChatList?: boolean
    translatorType: TranslatorType
    translatorInputLanguage?: string
    htmlTranslation?: boolean
    translatorPrompt: string
    translatorPresets: TranslatorPreset[]
    translatorPresetTags?: PresetTag[]
    translatorPresetId: number
    translationDialogPromptPresetId: string
    translationDialogModelPresetId: string
    translationDialogClearAfterConfirm: boolean
    top_p: number
    genTime: number
    promptSettings: PromptSettings
    top_k: number
    repetition_penalty: number
    min_p: number
    top_a: number
    modules: RisuModule[]
    moduleTags?: PresetTag[]
    enabledModules: string[]
    personaEnabledModules: Record<string, string[]>
    sideMenuRerollButton?: boolean
    requestInfoInsideChat?: boolean
    stickyChatToolbar?: boolean
    additionalParams: [string, string][]
    textAreaSize: number
    sideBarSize: number
    textAreaTextSize: number
    combineTranslation: boolean
    customPromptTemplateToggle: string
    globalChatVariables: { [key: string]: string }
    templateDefaultVariables: string
    goCharacterOnImport: boolean
    font: string
    customFont: string
    lineHeight: number
    comfyConfig: ComfyConfig
    comfyUiUrl: string
    useLegacyGUI: boolean
    claudeCachingExperimental: boolean
    unformatQuotes: boolean
    moduleIntergration: string
    hypaPresetIntegration?: string
    customCSS: string
    jsonSchemaEnabled: boolean
    jsonSchema: string
    strictJsonSchema: boolean
    extractJson: string
    statics: {
        messages: number
        imports: number
    }
    customQuotes: boolean
    customQuotesData?: [string, string, string, string]
    guiHTML: string
    systemContentReplacement: string
    systemRoleReplacement: 'user' | 'assistant'
    seperateParametersEnabled: boolean
    seperateParameters: {
        memory: SeparateParameters
        emotion: SeparateParameters
        translate: SeparateParameters
        otherAx: SeparateParameters
        overrides: Record<string, SeparateParameters>
    }
    translateBeforeHTMLFormatting: boolean
    autoTranslateLastOutputOnly: boolean
    autoTranslateCachedOnly: boolean
    notification: boolean
    customFlags: LLMFlags[]
    enableCustomFlags: boolean
    assetMaxDifference: number
    showModelInSidebar: boolean
    showPresetInSidebar: boolean
    showPersonaInSidebar: boolean
    showModuleSidebar: boolean
    disableMobileBackNavigation: boolean
    disableToggleBinding: boolean
    pluginV2: RisuPlugin[]
    showSavingIcon: boolean
    presetRegex: customscript[]
    banCharacterset: string[]
    hypaV3: boolean
    hypaV3Settings: HypaV3Settings // Seeds hypaV3Presets when migrating older databases.
    hypaV3Presets: HypaV3Preset[]
    hypaV3PresetId: number
    hypaV3PresetTags?: PresetTag[]
    reasoningEffort: number
    bulkEnabling: boolean
    showTranslationLoading: boolean
    showTranslationWithSource?: boolean
    showPreviousChatSwipeButtons: boolean
    returnCSSError: boolean
    useExperimentalGoogleTranslator: boolean
    thinkingTokens: number
    hypaCustomSettings: {
        url: string
        key: string
        model: string
    }
    localActivationInGlobalLorebook: boolean
    automaticCachePoint: boolean
    showRequestStatus: boolean
    seperateModelsForAxModels: boolean
    seperateModels: {
        memory: string
        emotion: string
        translate: string
        otherAx: string
    }
    hotkeys: Hotkey[]
    mobileGestures: MobileGestures
    modelPresets: ModelPreset[]
    modelPresetTags?: PresetTag[]
    // Existing chats without a binding resolve against the global default at runtime.
    defaultModelBinding?: ModelBindingSet
    // Local bindings survive missing presets so restoring a preset reconnects its modules.
    moduleModelBindings?: Record<string, string>
    apiKeyPool?: Record<string, ApiKeyPoolEntry>
    modelProfileRegistryCache?: RegistryCache
    // This timestamp signals updates to the models.dev catalog in persistent KV storage.
    modelProfileRegistryLastFetched?: number
    // Hidden profiles are still downloaded.
    modelProfileVisibilityLevel?: 'all' | 'hideDeprecated'
    // The allowlist keeps providers introduced by later catalogs off by default.
    modelProfileVisibleProviderIds?: string[]
    // Legacy inverse representation, removed after catalog hydration.
    modelProfileHiddenProviderIds?: string[]
    // Distinguish first-run defaults from an intentional empty list ("hide all").
    modelProfileProviderFilterInitialized?: boolean
    modelPresetDefaultMaxContext?: number
    modelPresetDefaultMaxResponse?: number
    modelPresetPromptPresetFirst?: boolean
    modelPresetPromptParamsFirst?: boolean
    authRefreshes: {
        url: string
        tokenUrl: string
        refreshToken: string
        clientId: string
        clientSecret: string
    }[]
    promptInfoInsideChat: boolean
    claudeBatching: boolean
    claude1HourCaching: boolean
    rememberToolUsage: boolean
    simplifiedToolUse: boolean
    /** -1000 disables the idle lock. */
    privacyGuardIdleLockMinutes: number
    showFirstMessagePages: boolean
    verbosity: number
    pluginCustomStorage: { [key: string]: unknown }
    // Ownership stays separate so existing plugin storage values keep their shape.
    pluginStorageMeta?: { [key: string]: { plugin: string; updatedAt: number } }
    showInputActionBar?: boolean
    chatLoadInitialPages?: number
    chatLoadAdditionalPages?: number
    settingsCloseButtonSize: number
    promptDiffPrefs: PromptDiffPrefs
    hideAllImages?: boolean
    preloadChatImages?: boolean
    autoScrollToNewMessage?: boolean
    alwaysScrollToNewMessage?: boolean
    newMessageButtonStyle?: string
    echoMessage?: string
    echoDelay?: number
    createFolderOnBranch?: boolean
    hamburgerButtonBottom?: boolean
    sidebarMenuOrder?: string[]
    sidebarMenuHidden?: string[]
    settingsMenuOrder?: string[]
    serverDriveShortcuts?: string[]
    useServerDriveForFileImport?: boolean
    sidebarMenuPluginOwners?: Record<string, string>
    hideLeftBarCollapseButton?: boolean
    blockquoteStyling?: boolean
    cornerBracketStyling?: boolean
    scrollButtonType?: 'four' | 'two' | 'off'
    hideRecentChats?: boolean
    autoCleanAssets?: boolean
    seperateParametersByModel?: boolean
    keepSessionAlive: boolean
    keiClipboard?: boolean
    /** Restored when the privacy guard stops forcing keiClipboard on. */
    keiClipboardBeforePrivacyGuard?: boolean
}

export interface SeparateParameters {
    temperature?: number
    top_k?: number
    repetition_penalty?: number
    min_p?: number
    top_a?: number
    top_p?: number
    frequency_penalty?: number
    presence_penalty?: number
    reasoning_effort?: number
    thinking_tokens?: number
    thinking_type?: 'off' | 'budget' | 'adaptive'
    adaptive_thinking_effort?: 'low' | 'medium' | 'high' | 'max'
    verbosity?: number
}

export interface botPreset extends PresetTagFields {
    id?: string
    name?: string
    mainPrompt: string
    jailbreak: string
    globalNote: string
    temperature: number
    maxContext: number
    maxResponse: number
    frequencyPenalty: number
    PresensePenalty: number
    formatingOrder: FormatingOrderItem[]
    currentPluginProvider?: string
    bias: [string, number][]
    promptTemplate?: PromptItem[]
    top_p?: number
    promptSettings?: PromptSettings
    repetition_penalty?: number
    min_p?: number
    top_a?: number
    customPromptTemplateToggle?: string
    templateDefaultVariables?: string
    moduleIntergration?: string
    hypaPresetIntegration?: string
    top_k?: number
    jsonSchemaEnabled?: boolean
    jsonSchema?: string
    strictJsonSchema?: boolean
    extractJson?: string
    seperateParametersEnabled?: boolean
    seperateParameters?: Database['seperateParameters']
    systemContentReplacement?: string
    systemRoleReplacement?: 'user' | 'assistant'
    enableCustomFlags?: boolean
    customFlags?: LLMFlags[]
    image?: string
    regex?: customscript[]
    reasonEffort?: number
    thinkingTokens?: number
    seperateModelsForAxModels?: boolean
    seperateModels?: Database['seperateModels']
    verbosity?: number
}

/** @deprecated Use PresetTag. */
export type PromptPresetFolder = PresetTag

export type { PresetTag }

export interface themePreset extends PresetTagFields {
    id: string
    name: string
    theme: string
    standardChatWidth?: 'standard' | 'wide' | 'full'
    guiHTML: string
    customCSS: string
    waifuWidth: number
    colorSchemeName: string
    colorScheme: ColorScheme
    textTheme: string
    customTextTheme: TextThemeColors
    font: string
    customFont: string
    zoomsize: number
    lineHeight: number
    iconsize: number
    textAreaSize: number
    textAreaTextSize: number
    sideBarSize: number
    assetWidth: number
    animationDurationMultiplier: number
    settingsCloseButtonSize: number
    showFirstMessagePages: boolean
    hideRealm: boolean
    hideAllImages?: boolean
    preloadChatImages?: boolean
    customBackground: string
    textScreenColor?: string
    textBorder?: boolean
    textBorderColor?: string
    showSavingIcon: boolean
    useAdditionalAssetsPreview: boolean
    useLegacyGUI: boolean
    unformatQuotes: boolean
    blockquoteStyling?: boolean
    cornerBracketStyling?: boolean
    customQuotes: boolean
    customQuotesData?: [string, string, string, string]
}

export interface NAIImgConfig {
    width: number
    height: number
    sampler: string
    noise_schedule: string
    steps: number
    scale: number
    cfg_rescale: number
    legacy_uc: boolean
    variety_plus: boolean
}

interface ComfyConfig {
    workflow: string
    timeout: number
}

export type FormatingOrderItem =
    | 'main'
    | 'jailbreak'
    | 'chats'
    | 'lorebook'
    | 'globalNote'
    | 'authorNote'
    | 'lastChat'
    | 'description'
    | 'postEverything'
    | 'personaPrompt'

export interface PromptDiffPrefs {
    diffStyle: 'line' | 'intraline'
    formatStyle: 'raw' | 'card'
    viewStyle: 'unified' | 'split'
    isGrouped: boolean
    showOnlyChanges: boolean
    contextRadius: number
}
