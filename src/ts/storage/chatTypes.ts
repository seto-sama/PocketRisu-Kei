import type { triggerscript as triggerscriptMain } from '../process/triggerTypes'
import type { SerializableHypaV3Data } from '../process/memory/hypav3'
import type { OpenAIChat } from '../process/index.svelte'
import type { ModelBindingSet } from '../preset/types'

export interface customscript {
    comment: string
    in: string
    out: string
    type: string
    flag?: string
    ableFlag?: boolean
}

export type triggerscript = triggerscriptMain

export interface loreBook {
    key: string
    secondkey: string
    insertorder: number
    comment: string
    content: string
    mode: 'multiple' | 'constant' | 'normal' | 'child' | 'folder'
    alwaysActive: boolean
    selective: boolean
    role?: 'system' | 'user' | 'assistant'
    extentions?: {
        risu_case_sensitive: boolean
        risu_imageTagBundleId?: string
    }
    activationPercent?: number
    loreCache?: {
        key: string
        data: string[]
    }
    useRegex?: boolean
    bookVersion?: number
    id?: string
    folder?: string
}

export interface character {
    type?: 'character'
    name: string
    image?: string
    firstMessage: string
    desc: string
    notes: string
    chats: Chat[]
    chatFolders: ChatFolder[]
    bias: [string, number][]
    /** Opening a character migrates legacy emotion images into additionalAssets. */
    emotionImages?: [string, string][]
    globalLore: loreBook[]
    chaId: string
    customscript: customscript[]
    triggerscript: triggerscript[]
    utilityBot: boolean
    exampleMessage: string
    removedQuotes?: boolean
    creatorNotes: string
    systemPrompt: string
    postHistoryInstructions: string
    alternateGreetings: string[]
    tags: string[]
    creator: string
    personality: string
    scenario: string
    firstMsgIndex: number
    loreSettings?: loreSettings
    loreExt?: Record<string, unknown> & { risu_fullWordMatching?: boolean; risu_imageTagBundleLorebookId?: string }
    additionalData?: {
        tag?: string[]
        creator?: string
        character_version?: string
    }
    ttsPresetId?: string
    supaMemory?: boolean
    additionalAssets?: [string, string, string][]
    replaceGlobalNote: string
    backgroundHTML?: string
    backgroundCSS?: string
    license?: string
    additionalText: string
    scriptstate?: { [key: string]: string | number | boolean }
    depth_prompt?: { depth: number; prompt: string }
    extentions?: Record<string, unknown>
    largePortrait?: boolean
    trashTime?: number
    /** Restoring a trashed character can recreate its original folder. */
    trashFolder?: Omit<folder, 'data'>
    nickname?: string
    source?: string[]
    group_only_greetings?: string[]
    creation_date?: number
    modification_date?: number
    ccAssets?: Array<{
        type: string
        uri: string
        name: string
        ext: string
    }>
    defaultVariables?: string
    onboarding?: CharacterOnboarding
    lowLevelAccess?: boolean
    hideChatIcon?: boolean
    lastInteraction?: number
    translatorNote?: string
    escapeOutput?: boolean
    prebuiltAssetCommand?: boolean
    prebuiltAssetStyle?: string
    prebuiltAssetExclude?: string[]
    modules?: string[]
    moduleNamespace?: string
    coldstorage?: string
    coldStoragedChats?: string[]
    customModuleToggle?: string
}

export interface loreSettings {
    tokenBudget: number
    scanDepth: number
    recursiveScanning: boolean
    fullWordMatching?: boolean
}

export type FolderDisplayMode = 'icon' | 'image' | 'name'

export interface folder {
    displayMode?: FolderDisplayMode
    icon?: string
    name: string
    data: string[]
    color: string
    id: string
    localOnly?: boolean
    imgFile?: string
    img?: string
}

export interface Chat {
    message: Message[]
    note: string
    name: string
    localLore: loreBook[]
    isStreaming?: boolean
    scriptstate?: { [key: string]: string | number | boolean }
    modules?: string[]
    imageReferencePresetIds?: string[]
    id?: string
    bindedPersona?: string
    bindedBotPreset?: string
    fmIndex?: number
    /** The greeting lives on the character, so each chat stores its own disabled flag. */
    firstMessageDisabled?: boolean
    hypaV3Data?: SerializableHypaV3Data
    folderId?: string
    lastDate?: number
    /** Import and export these fields together for bookmark compatibility. */
    bookmarks?: string[]
    bookmarkNames?: { [chatId: string]: string }
    bookmarkTagIds?: { [chatId: string]: string[] }
    supaMemory?: boolean
    savedToggleValues?: Record<string, string>
    modelBinding?: ModelBindingSet
    usePromptPresetParams?: boolean
    onboardingDone?: boolean
    /** In-memory flag while the chat body loads from the server. */
    _placeholder?: boolean
}

export interface OnboardingOption {
    label: string
    value: string
}

export interface OnboardingQuestion {
    id: string
    title: string
    description?: string
    type: 'single' | 'multiple' | 'text'
    varName: string
    required?: boolean
    options: OnboardingOption[]
    placeholder?: string
}

export interface CharacterOnboarding {
    enabled: boolean
    mode: 'form' | 'html'
    title?: string
    description?: string
    questions: OnboardingQuestion[]
    html?: string
    floatingButton?: boolean
}

export type { ChatStub } from './chatStub'

export type ChatOrStub = Chat | import('./chatStub').ChatStub

export interface ChatFolder {
    id: string
    name?: string
    color?: string
    folded: boolean
    localOnly?: boolean
    icon?: string
}

export interface Message {
    role: 'user' | 'char'
    data: string
    kind?: 'imageGeneration'
    saying?: string
    chatId?: string
    time?: number
    generationInfo?: MessageGenerationInfo
    promptInfo?: MessagePresetInfo
    name?: string
    disabled?: false | true | 'allBefore'
    isComment?: boolean
    isRecovering?: boolean
    recoveryDisplayData?: string
    swipes?: string[]
    swipeId?: number
    // Parallel metadata keeps swipes as strings for card/save compatibility.
    swipeMetadata?: MessageSwipeMetadata[]
}

export interface MessageSwipeMetadata {
    chatId?: string
    time?: number
    generationInfo?: MessageGenerationInfo
    promptInfo?: MessagePresetInfo
}

export interface MessageGenerationInfo {
    model?: string
    generationId?: string
    inputTokens?: number
    /** Configured output token limit at generation time. */
    outputTokens?: number
    maxContext?: number
    stageTiming?: {
        stage1?: number
        stage2?: number
        stage3?: number
        stage4?: number
    }
}

export interface MessagePresetInfo {
    promptName?: string
    promptToggles?: { key: string; value: string }[]
    promptText?: OpenAIChat[]
}
