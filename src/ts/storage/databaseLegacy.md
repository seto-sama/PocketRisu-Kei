# RisuAI·PocketRisu의 database.bin 타입과 필드 목록

Kei의 [DB 타입](databaseTypes.ts)과 [캐릭터·채팅 타입](chatTypes.ts)에 같은 이름으로 선언되지 않은 항목만 표시한다.
`R`은 RisuAI, `P`는 PocketRisu, `RP`는 두 프로젝트에 공통인 선언을 뜻한다.

## AINsettings (타입 전체)

```text
RP  badwords: string
RP  rep_pen: number
RP  rep_pen_range: number
RP  rep_pen_slope: number
RP  stoptokens: string
RP  top_a: number
RP  top_k: number
RP  top_p: number
RP  typical_p: number
```

## ArchivedCharacterStub (타입 전체)

```text
 P  archivedAt: number
 P  bytes: number
 P  chaId: string
 P  chatCount: number
 P  chatIds: string[]
 P  creation_date?: number
 P  image: string
 P  lastInteraction: number
 P  name: string
 P  nickname?: string
 P  tags: string[]
 P  trashedAt?: number
 P  trashedFromFolder?: string
```

## BlockedRealmCreator (타입 전체)

```text
RP  type BlockedRealmCreator = { id: string; name: string; }
```

## Chat

```text
R   GLGlobalVariables?: { [key: string]: string; }
RP  activeStreamingDisplayOptimizationMode?: StreamingDisplayOptimizationMode
R   hypaV2Data?: SerializableHypaV2Data
R   lastMemory?: string
 P  memoryPresetId?: string
 P  savedToggleUnsetKeys?: string[]
RP  sdData?: string
RP  suggestMessages?: string[]
R   supaMemoryData?: string
R   useLocallySetGlobalVariables?: boolean
 P  useModelPreset?: boolean
```

## ComfyConfig

```text
RP  negInputName: string
RP  negNodeID: string
RP  posInputName: string
RP  posNodeID: string
```

## CustomSideBarItem (타입 전체)

```text
R   id: string
R   label: string
R   subType: string
R   type: "model" | "databaseKey" | "loadout" | "persona" | "preset" | "setting"
```

## Database

```text
RP  ImagenAspectRatio: string
RP  ImagenImageSize: string
RP  ImagenModel: string
RP  ImagenPersonGeneration: string
RP  JinjaTemplate: string
RP  NAII2I: boolean
RP  NAIImgUrl: string
RP  NAIREF: boolean
RP  NAIadventure?: boolean
RP  NAIappendName?: boolean
RP  NAIsettings: NAISettings
RP  OAIPrediction: string
RP  OaiCompAPIKeys: { [key: string]: string; }
R   account?: { token: string; id: string; data: { refresh_token?: string; access_token?: string; expires_in?: number; }; useSync?: boolean; kei?: boolean; sionyw?: boolean; name?: string; }
 P  account?: { token: string; id: string; data: { refresh_token?: string; access_token?: string; expires_in?: number; }; useSync?: boolean; }
R   adaptiveThinkingEffort: "low" | "medium" | "high" | "xhigh" | "max"
 P  adaptiveThinkingEffort: "low" | "medium" | "high" | "max"
RP  additionalPrompt: string
RP  aiModel: string
RP  ainconfig: AINsettings
RP  allowAllExtentionFiles?: boolean
 P  allowV21Plugin: boolean
 P  allowV2Plugin: boolean
RP  animationSpeed: number
RP  antiClaudeOverload: boolean
RP  antiServerOverloads: boolean
RP  apiType: string
R   applyAdditionalParamsToAll: boolean
R   askRemoval: boolean
RP  assetWidth: number
RP  autoContinueChat: boolean
RP  autoContinueMinTokens: number
RP  autoSuggestClean: boolean
RP  autoSuggestPrefix: string
RP  autoSuggestPrompt: string
RP  autofillRequestUrl: boolean
RP  auxModelUnderModelSettings: boolean
RP  betaMobileGUI: boolean
RP  botPresetsId: number
RP  botSettingAtStart: false
RP  chainOfThought?: boolean
 P  chatCompression: boolean
RP  checkCorruption?: boolean
RP  cipherChat: boolean
RP  claudeAPIKey: string
RP  claudeAws: boolean
RP  claudeCachingExperimental: boolean
RP  claudeRetrivalCaching: boolean
RP  cohereAPIKey: string
R   coldstorage: boolean
R   confirmOnLeave?: boolean
RP  customAPIFormat: LLMFormat
R   customColorScheme: ColorScheme
R   customGUI: string
RP  customModels: { id: string; internalId: string; url: string; format: LLMFormat; tokenizer: LLMTokenizer; key: string; name: string; params: string; flags: LLMFlags[]; }[]
RP  customProxyRequestModel: string
R   customSidebarItems: CustomSideBarItem[]
RP  customTokenizer: string
RP  dallEQuality: string
RP  deeplOptions: { key: string; freeApi: boolean; }
RP  deeplXOptions: { url: string; token: string; }
R   deepseekReasoningEffort: "low" | "high" | "max"
R   deepseekThinkingType: "off" | "enabled"
 P  defaultToggleUnsetKeys?: string[]
 P  defaultToggleValues?: Record<string, string>
RP  descriptionPrefix: string
RP  didFirstSetup: boolean
R   disableAprilFools?: boolean
 P  disableMobileDragDrop: boolean
RP  disableSeperateParameterChangeOnPresetChange?: boolean
RP  doNotChangeFallbackModels: boolean
RP  doNotChangeSeperateModels: boolean
RP  dynamicAssets: boolean
RP  dynamicAssetsEditDisplay: boolean
RP  dynamicModelRegistry?: boolean
RP  dynamicOutput?: DynamicOutput
RP  elevenLabKey: string
RP  emotionProcesser: "submodel" | "embedding"
RP  emotionPrompt: string
RP  emotionPrompt2: string
RP  enableBookmark?: boolean
RP  enableDevTools: boolean
RP  enableRemoteSaving?: boolean
R   enableRisuaiProTools?: boolean
RP  enableScrollToActiveChar: boolean
R   encryptLocalBackup?: boolean
R   epEnabled?: boolean
RP  falLora: string
RP  falLoraName: string
RP  falLoraScale: number
RP  falModel: string
RP  falToken: string
RP  fallbackModels: { memory: string[]; emotion: string[]; translate: string[]; otherAx: string[]; model: string[]; }
RP  fallbackWhenBlankResponse: boolean
RP  fishSpeechKey: string
RP  forceProxyAsOpenAI?: boolean
RP  forceReplaceUrl: string
RP  fullScreen: boolean
RP  geminiStream?: boolean
RP  generationSeed: number
RP  globalscript: customscript[]
RP  google: { accessToken: string; projectId: string; }
RP  googleClaudeTokenizing: boolean
RP  gptVisionQuality: string
RP  groupOtherBotRole?: string
RP  groupTemplate?: string
R   hanuraiEnable: boolean
R   hanuraiSplit: boolean
R   hanuraiTokens: number
RP  heightMode: string
RP  hideApiKey: boolean
 P  hideMessagePageCount?: boolean
R   hideRelatedLinks: boolean
RP  hordeConfig: hordeConfig
RP  hubServerType?: string
RP  huggingfaceKey: string
R   hypaAllocatedTokens: number
R   hypaChunkSize: number
R   hypaMemory: boolean
R   hypaMemoryKey: string
R   hypav2: boolean
RP  igpPrompt: string
RP  inlayErrorResponse: boolean
 P  inlayImageLossless: boolean
 P  inlayImagePriority: boolean
R   inlayPreserveMetadata?: boolean
R   instantRemove: boolean
RP  instructChatTemplate: string
R   keiServerURL: string
RP  koboldURL: string
R   lastLoadedLoadoutName: string
RP  lastPatchNoteCheckVersion?: string
RP  legacyMediaFindings?: boolean
RP  legacyTranslation: boolean
RP  lightningRealmImport: boolean
R   loadoutApplyOptions: { modules: boolean; globalVariables: boolean; preset: boolean; persona: boolean; }
R   loadouts: Loadout[]
RP  localNetworkMode: boolean
RP  localNetworkTimeoutSec: number
RP  localStopStrings?: string[]
RP  longPressToPopupEditor?: boolean
RP  loreBook: { name: string; data: loreBook[]; }[]
RP  loreBookPage: number
RP  mancerHeader: string
R   maxSupaChunkSize: number
RP  memoryLimitThickness?: number
 P  memoryPresetFolders?: PromptPresetFolder[]
 P  memoryPresetId: string
 P  memoryPresets: MemoryPreset[]
RP  menuSideBar: boolean
R   messageActions?: MessageActionSetting[]
RP  mistralKey?: string
 P  modelPresetFolders?: PromptPresetFolder[]
 P  modelPresetMigrationAppliedAt?: number
 P  modelPresetMigrationReport?: ModelPresetMigrationSummary
 P  modelPresetMigrationVersion?: number
 P  modelProfileRegistryBaseUrl?: string
 P  modelRegistrySeen?: Record<string, number>
RP  modelTools: string[]
 P  moduleFolders?: PromptPresetFolder[]
 P  moduleModelBindingsEnabled?: boolean
RP  moveInsteadOfCopyOnCMPConvert?: boolean
R   nanogptInputMode: "list" | "manual"
RP  nanogptKey: string
RP  nanogptProvider: string
RP  nanogptRequestModel: string
RP  nanogptRequestModelName: string
RP  nanogptSubscriptionState: string
RP  nanogptUseSubscriptionEndpoint: boolean
RP  newImageHandlingBeta?: boolean
RP  newOAIHandle: boolean
RP  noWaitForTranslate: boolean
 P  nodeOnlyArchivedCharacters?: ArchivedCharacterStub[]
 P  nodeOnlyAutoCleanAssets?: boolean
 P  nodeOnlyHiddenCharacterIds?: string[]
 P  nodeOnlyHideArchivedCharacters?: boolean
 P  nodeOnlyHideRecentChats?: boolean
 P  nodeOnlyModelModeLock?: "legacy" | "preset" | "none"
 P  nodeOnlyRestoreLastChat?: boolean
 P  nodeOnlyScrollButtonType?: "four" | "two" | "off"
 P  nodeOnlyServerSideRequests?: boolean
 P  nodeOnlyStandardChatWidth: "standard" | "wide" | "full"
 P  nodeOnlyTransferSizeWarning?: boolean
RP  notification: boolean
RP  novellistAPI: string
R   ollamaApiKey: string
R   ollamaCloudModel: string
R   ollamaCloudModelName: string
R   ollamaInputMode: "list" | "manual"
RP  ollamaModel: string
R   ollamaModelName: string
R   ollamaModelSource: "local" | "cloud"
R   ollamaRequestFormat: LLMFormat
R   ollamaThinkingMode: "auto" | "off" | "on" | "low" | "medium" | "high"
RP  ollamaURL: string
RP  ooba: OobaSettings
R   openAIFlexProcessing: boolean
RP  openAIKey: string
RP  openaiCompatImage: { url: string; key: string; model: string; size: string; quality: string; }
RP  openrouterFallback: boolean
R   openrouterInputMode: "list" | "manual"
RP  openrouterKey: string
RP  openrouterMiddleOut: boolean
RP  openrouterProvider: { order: string[]; only: string[]; ignore: string[]; }
RP  openrouterRequestModel: string
R   openrouterRequestModelName: string
RP  outputImageModal: boolean
 P  personaFolders?: PromptPresetFolder[]
RP  playMessage: boolean
RP  playMessageOnTranslateEnd: boolean
RP  pluginDevelopMode?: boolean
 P  pluginFolders?: PromptPresetFolder[]
RP  presetChain: string
RP  promptPreprocess: boolean
 P  promptPresetFolders?: PromptPresetFolder[]
RP  promptTextInfoInsideChat: boolean
RP  proxyKey: string
RP  proxyRequestModel: string
RP  realmDirectOpen: boolean
RP  removeIncompleteResponse: boolean
R   removePunctuationHypa?: boolean
RP  requestLocation: string
 P  requestLogEnabled: boolean
 P  requestLogStreamUsage: boolean
RP  reverseProxyOobaArgs: OobaChatCompletionRequestParams
RP  reverseProxyOobaMode: boolean
RP  roundIcons: boolean
RP  saveSignatures?: boolean
RP  saveTime?: number
RP  sdCFG: number
RP  sdConfig: sdConfig
RP  sdSteps: number
RP  sendWithEnter: boolean
RP  seperateParametersByModel?: boolean
RP  settingsCloseButtonSize: number
RP  showDeprecatedTriggerV1: boolean
RP  showDeprecatedTriggerV2: boolean
RP  showFolderName: boolean
RP  showMemoryLimit: boolean
RP  showMenuChatList?: boolean
RP  showMenuHypaMemoryModal: boolean
RP  showPromptComparison: boolean
RP  showUnrecommended: boolean
RP  sideMenuRerollButton?: boolean
R   skipSavingAssetsOnWebSync?: boolean
R   splitChatSaving?: boolean
RP  stabilityKey: string
RP  stabilityModel: string
RP  stabllityStyle: string
RP  streamGeminiThoughts: boolean
RP  streamingDisplayOptimizationMode?: StreamingDisplayOptimizationMode
RP  subModel: string
R   supaMemoryPrompt: string
R   supaModelType: string
RP  textScreenBorder?: string
RP  textScreenRounded?: boolean
RP  textgenWebUIBlockingURL: string
RP  textgenWebUIStreamURL: string
RP  thinkingType: "off" | "budget" | "adaptive"
RP  toggleConfirmRecommendedPreset?: boolean
RP  translatorMaxResponse: number
RP  useAdditionalAssetsPreview: boolean
RP  useAutoSuggestions: boolean
RP  useAutoTranslateInput: boolean
RP  useChatCopy: boolean
RP  useChatSticker: boolean
 P  useCustomModelRegistry?: boolean
RP  useExperimental: boolean
RP  useInstructPrompt: boolean
R   useLegacyCBS?: boolean
R   useLegacyMacOSCtrlHotkeys: boolean
 P  useModelPresetByDefault?: boolean
RP  usePlainFetch: boolean
RP  useTokenizerCaching: boolean
RP  vertexAccessToken: string
RP  vertexAccessTokenExpires: number
RP  vertexClientEmail: string
RP  vertexPrivateKey: string
RP  vertexRegion: string
RP  voicevoxUrl: string
RP  waifuWidth2: number
RP  wavespeedImage: { key: string; model: string; loras: Array<{ path: string; scale: number; }>; reference_mode: string; reference_image: string; reference_base64image: string; }
RP  webUiUrl: string
```

## DynamicOutput (타입 전체)

```text
RP  autoAdjustSchema: boolean
RP  dynamicMemory: boolean
RP  dynamicMessages: boolean
RP  dynamicOutputPrompt: boolean
RP  dynamicRequest: boolean
RP  dynamicResponseTiming: boolean
RP  showTypingEffect: boolean
```

## InlayImageFormat (타입 전체)

```text
R   type InlayImageFormat = "png" | "webp" | "jpeg"
```

## InlayImageQuality (타입 전체)

```text
R   type InlayImageQuality = "low" | "balanced" | "high"
```

## Message

```text
RP  otherUser?: boolean
```

## MessageGenerationInfo

```text
 P  modelId?: string
R   stopReason?: string
R   tokenBreakdown?: PromptTokenBreakdown
R   truncated?: boolean
```

## NAIImgConfig

```text
RP  InfoExtracted: number
RP  autoSmea: boolean
RP  base64image: string
RP  character_base64image: string
RP  character_image: string
RP  decrisp: boolean
RP  image: string
RP  noise: number
RP  reference_image_multiple?: string[]
RP  reference_mode: string
RP  reference_strength_multiple?: number[]
RP  sm: boolean
RP  sm_dyn: boolean
RP  strength: number
RP  style_aware: boolean
RP  use_coords: boolean
RP  v4_negative_prompt: NAIImgConfigV4NegativePrompt
RP  v4_prompt: NAIImgConfigV4Prompt
RP  vibe_data?: NAIVibeData
RP  vibe_model_selection?: string
```

## NAIImgConfigV4Caption (타입 전체)

```text
RP  base_caption: string
RP  char_captions: NAIImgConfigV4CharCaption[]
```

## NAIImgConfigV4CharCaption (타입 전체)

```text
RP  centers: { x: number; y: number; }[]
RP  char_caption: string
```

## NAIImgConfigV4NegativePrompt (타입 전체)

```text
RP  caption: NAIImgConfigV4Caption
RP  legacy_uc: boolean
```

## NAIImgConfigV4Prompt (타입 전체)

```text
RP  caption: NAIImgConfigV4Caption
RP  use_coords: boolean
RP  use_order: boolean
```

## NAIVibeData (타입 전체)

```text
RP  createdAt: number
RP  encodings: { [key: string]: { [key: string]: NAIVibeEncoding; }; }
RP  id: string
RP  identifier: string
RP  image: string
RP  importInfo: { model: string; information_extracted: number; strength: number; }
RP  name: string
RP  thumbnail: string
RP  type: string
RP  version: number
```

## NAIVibeEncoding (타입 전체)

```text
RP  encoding: string
RP  params: { information_extracted: number; }
```

## OobaSettings (타입 전체)

```text
RP  add_bos_token: boolean
RP  ban_eos_token: boolean
RP  do_sample: boolean
RP  early_stopping: boolean
RP  encoder_repetition_penalty: number
RP  epsilon_cutoff: number
RP  eta_cutoff: number
RP  formating: { header: string; systemPrefix: string; userPrefix: string; assistantPrefix: string; seperator: string; useName: boolean; }
RP  length_penalty: number
RP  max_new_tokens: number
RP  min_length: number
RP  no_repeat_ngram_size: number
RP  num_beams: number
RP  penalty_alpha: number
RP  repetition_penalty: number
RP  seed: number
RP  skip_special_tokens: boolean
RP  temperature: number
RP  tfs: number
RP  top_a: number
RP  top_k: number
RP  top_p: number
RP  truncation_length: number
RP  typical_p: number
```

## OutputModal (타입 전체)

```text
RP  type OutputModal = "image" | "audio" | "video"
```

## PromptPresetFolder (타입 전체)

```text
 P  id: string
 P  name: string
```

## PromptTokenBreakdown (타입 전체)

```text
R   type PromptTokenBreakdown = Partial<Record<PromptTokenSource, number>>
```

## PromptTokenSource (타입 전체)

```text
R   type PromptTokenSource = "prompt" | "description" | "persona" | "authorNote" | "lorebook" | "memory" | "chat" | "postEverything" | "other"
```

## RisuPersona

```text
 P  folderId?: string
```

## SeparateParameters

```text
R   deepseek_reasoning_effort?: "low" | "high" | "max"
R   deepseek_thinking_type?: "off" | "enabled"
RP  outputImageModal?: boolean
```

## StreamingDisplayOptimizationMode (타입 전체)

```text
RP  type StreamingDisplayOptimizationMode = "off" | "balanced" | "strong"
```

## botPreset

```text
RP  JinjaTemplate?: string
RP  NAISettings?: NAISettings
RP  NAIadventure?: boolean
RP  NAIappendName?: boolean
R   adaptiveThinkingEffort?: "low" | "medium" | "high" | "xhigh" | "max"
 P  adaptiveThinkingEffort?: "low" | "medium" | "high" | "max"
RP  aiModel?: string
RP  ainconfig: AINsettings
RP  apiType?: string
RP  autoSuggestClean?: boolean
RP  autoSuggestPrefix?: string
RP  autoSuggestPrompt?: string
RP  customAPIFormat?: LLMFormat
RP  customProxyRequestModel?: string
R   deepseekReasoningEffort?: "low" | "high" | "max"
R   deepseekThinkingType?: "off" | "enabled"
RP  dynamicOutput?: DynamicOutput
RP  fallbackModels?: { memory: string[]; emotion: string[]; translate: string[]; otherAx: string[]; model: string[]; }
RP  fallbackWhenBlankResponse?: boolean
 P  folderId?: string
RP  forceReplaceUrl?: string
RP  forceReplaceUrl2?: string
RP  groupOtherBotRole?: string
RP  groupTemplate?: string
RP  instructChatTemplate?: string
RP  koboldURL?: string
RP  localNetworkMode?: boolean
RP  localNetworkTimeoutSec?: number
RP  localStopStrings?: string[]
 P  modelBinding?: ModelBindingFields["modelBinding"]
RP  modelTools?: string[]
RP  ooba: OobaSettings
RP  openAIKey?: string
RP  openrouterProvider?: { order: string[]; only: string[]; ignore: string[]; }
RP  openrouterRequestModel?: string
R   openrouterRequestModelName?: string
RP  outputImageModal?: boolean
RP  promptPreprocess: boolean
RP  proxyKey?: string
RP  proxyRequestModel?: string
RP  reverseProxyOobaArgs?: OobaChatCompletionRequestParams
RP  subModel?: string
 P  subModelBinding?: ModelBindingFields["subModelBinding"]
 P  taskModelBindings?: ModelBindingFields["taskModelBindings"]
RP  textgenWebUIBlockingURL?: string
RP  textgenWebUIStreamURL?: string
RP  thinkingType?: "off" | "budget" | "adaptive"
RP  useInstructPrompt?: boolean
```

## character

```text
 P  additionalAssetManifest?: import("./nodeStorage").AssetManifestDescriptor
RP  characterVersion: string
RP  chatPage: number
RP  doNotChangeSeperateModels?: boolean
RP  fishSpeechConfig?: { model?: { _id: string; title: string; description: string; }; chunk_length: number; normalize: boolean; }
RP  gptSoVitsConfig?: { url?: string; use_auto_path?: boolean; ref_audio_path?: string; use_long_audio?: boolean; ref_audio_data?: { fileName: string; assetId: string; }; volume?: number; text_lang?: "auto" | "auto_yue" | "en" | "zh" | "ja" | "yue" | "ko" | "all_zh" | "all_ja" | "all_yue" | "all_ko"; text?: string; use_prompt?: boolean; prompt?: string | null; prompt_lang?: "auto" | "auto_yue" | "en" | "zh" | "ja" | "yue" | "ko" | "all_zh" | "all_ja" | "all_yue" | "all_ko"; top_p?: number; temperature?: number; speed?: number; top_k?: number; text_split_method?: "cut0" | "cut1" | "cut2" | "cut3" | "cut4" | "cut5"; }
RP  hfTTS?: { model: string; language: string; }
RP  imported?: boolean
RP  inlayViewScreen?: boolean
R   lorePlus?: boolean
 P  memoryPresetId?: string
RP  naittsConfig?: { customvoice?: boolean; voice?: string; version?: string; }
RP  newGenData?: { prompt: string; negative: string; instructions: string; emotionInstructions: string; }
RP  oaiTTSConfig?: { enabled?: boolean; baseURL?: string; apiKey?: string; model?: string; voice?: string; format?: "mp3" | "opus" | "aac" | "flac" | "wav" | "pcm"; }
RP  oaiVoice?: string
RP  private?: boolean
RP  realmId?: string
RP  reloadKeys?: number
RP  sdData: [ string, string ][]
RP  ttsMode?: string
RP  ttsReadOnlyQuoted?: boolean
RP  ttsSpeech?: string
RP  viewScreen: "emotion" | "none" | "imggen"
RP  virtualscript?: string
RP  vits?: OnnxModelFiles
RP  voicevoxConfig?: { speaker?: string; SPEED_SCALE?: number; PITCH_SCALE?: number; INTONATION_SCALE?: number; VOLUME_SCALE?: number; }
```

## folder

```text
 P  nodeOnlyDisplay?: FolderDisplayMode
 P  nodeOnlyIcon?: string
```

## groupChat (타입 전체)

```text
R   additionalAssets?: [ string, string, string ][]
R   additionalData?: any
R   additionalText?: string
R   alternateGreetings?: string[]
R   autoMode: boolean
R   backgroundCSS?: string
R   backgroundHTML?: string
R   chaId: string
R   characterActive: boolean[]
R   characterTalks: number[]
R   characters: string[]
R   chatFolders: ChatFolder[]
R   chatPage: number
R   chats: Chat[]
R   coldStoragedChats?: string[]
R   coldstorage?: string
R   creatorNotes?: string
R   customscript: customscript[]
R   defaultVariables?: string
R   depth_prompt?: { depth: number; prompt: string; }
R   emotionImages: [ string, string ][]
R   exampleMessage?: string
R   firstMessage: string
R   firstMsgIndex?: number
R   fishSpeechConfig?: any
R   globalLore: loreBook[]
R   gptSoVitsConfig?: any
R   hfTTS?: any
R   hideChatIcon?: boolean
R   image?: string
R   lastInteraction?: number
R   license?: string
R   lorePlus?: boolean
R   loreSettings?: loreSettings
R   lowLevelAccess?: boolean
R   modules?: string[]
R   naittsConfig?: any
R   name: string
R   nickname?: string
R   oaiTTSConfig?: any
R   oaiVoice?: string
R   oneAtTime?: boolean
R   orderByOrder?: boolean
R   personality?: string
R   prebuiltAssetCommand?: boolean
R   prebuiltAssetExclude?: string[]
R   prebuiltAssetStyle?: string
R   realmId: string
R   reloadKeys?: number
R   removedQuotes?: boolean
R   replaceGlobalNote?: string
R   scenario?: string
R   suggestMessages?: string[]
R   supaMemory?: boolean
R   systemPrompt?: string
R   translatorNote?: string
R   trashTime?: number
R   ttsMode?: string
R   ttsReadOnlyQuoted?: boolean
R   ttsSpeech?: string
R   type: "group"
R   useCharacterLore: boolean
R   utilityBot?: boolean
R   viewScreen: "single" | "multiple" | "none" | "emp"
R   virtualscript?: string
R   vits?: OnnxModelFiles
R   voicevoxConfig?: any
```

## hordeConfig (타입 전체)

```text
RP  apiKey: string
RP  model: string
RP  softPrompt: string
```

## sdConfig (타입 전체)

```text
RP  denoising_strength: number
RP  enable_hr: boolean
RP  height: number
RP  hr_scale: number
RP  hr_upscaler: string
RP  sampler_name: string
RP  script_name: string
RP  width: number
```

## themePreset

```text
 P  animationSpeed: number
 P  assetWidth: number
 P  betaMobileGUI: boolean
 P  hideApiKey: boolean
 P  hideMessagePageCount?: boolean
 P  memoryLimitThickness?: number
 P  menuSideBar: boolean
 P  nodeOnlyStandardChatWidth?: "standard" | "wide" | "full"
 P  roundIcons: boolean
 P  settingsCloseButtonSize: number
 P  showFolderName: boolean
 P  showMemoryLimit: boolean
 P  showPromptComparison: boolean
 P  textScreenBorder?: string
 P  textScreenRounded?: boolean
 P  useAdditionalAssetsPreview: boolean
 P  useChatCopy: boolean
 P  useChatSticker: boolean
 P  waifuWidth2: number
```
