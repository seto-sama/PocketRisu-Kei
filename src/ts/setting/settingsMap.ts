import { language } from 'src/lang'
import { SettingsRoute, type SettingsRouteValue } from '../routing'
import type { Database } from '../storage/database.svelte'
import type { SettingsSubmenuKey } from '../stores.svelte'
import type { SettingItem, SettingMeta } from './types'
import {
  accessibilityBehaviorItems,
  accessibilityBrowserItems,
  accessibilityChatPanelItems,
  accessibilityEditingItems,
  accessibilityMenuBarItems,
  accessibilityScrollItems,
} from './accessibilitySettingsData'
import {
  advancedDataDisplayItems,
  advancedLaboratoryItems,
  advancedLorebookItems,
  advancedRequestItems,
} from './advancedSettingsData'
import { backupActions, backupScheduleItems } from './backupSettingsData'
import { lastBackupSettings } from '../drive/backupSettings'
import {
  displayBlurItems,
  displayChatImageItems,
  displayChatTextItems,
  displayHomeItems,
  displaySizeItems,
  displayThemeGeneralSettingsItems,
  displayThemePaletteSettingsItems,
  displayThemeTextPaletteSettingsItems,
  notificationItems,
  soundVolumeItems,
} from './displaySettingsData.svelte'
import { hotkeyChatInputItems, hotkeyItems, shakeGestureItems, tapGestureItems } from './hotkeySettingsData'
import {
  embeddingItems,
  hypaActive,
  hypaGeneralItems,
  hypaMemoryItems,
  hypaPresetSettings,
  hypaSearchItems,
  hypaSummaryItems,
} from './hypaMemorySettingsData'
import { imageItems, imagePresetItems, imagePresetSettings, imageReferenceItems } from './imageSettingsData'
import { inlayImageSettingsItems } from './inlayImageSettingsData'
import {
  languageAndDisplaySettingsItems,
  translationBehaviorItems,
  translatorConfigurationItems,
} from './languageSettingsData.svelte'
import {
  modelPresetBindingItems,
  modelPresetOtherOptionsItems,
  modelPresetRegistryOptionsItems,
} from './modelPresetOptionsData'
import {
  activePromptPreset,
  promptPresetBasicInfoItems,
  promptPresetCustomItems,
  promptPresetJsonSchemaItems,
  promptPresetParameterItems,
  promptPresetProcessingItems,
} from './promptPresetSettingsData.svelte'
import { ttsGeneralItems, ttsPresetItems, ttsPresetSettings } from './ttsSettingsData'

interface SettingsSection {
  title?: () => string
  warning?: () => string
  // What the items bind to, when not the database root.
  target?: (db: Database) => object | undefined
  condition?: SettingMeta['condition']
  // Items without a type get their control from the page.
  items: (SettingItem | SettingMeta)[]
}
export interface SettingsTab {
  label: () => string
  // Only tabs with keywords are search results themselves; "Others" or "Settings" would be noise.
  keywords?: string[]
  sections?: SettingsSection[]
}
export interface SettingsPage {
  route: SettingsRouteValue
  label: () => string
  keywords?: string[]
  menuKey?: SettingsSubmenuKey
  // A tab's value in settingsMenu is its position here.
  tabs?: SettingsTab[]
}

const hypaSection = (title: () => string, items: SettingsSection['items']): SettingsSection => ({
  title,
  items,
  target: hypaPresetSettings,
  condition: hypaActive,
})

// Settings pages and settings search both read this map.
export const settingsPages = {
  modelPreset: {
    route: SettingsRoute.ModelPreset,
    label: () => language.modelPresetMenu,
    keywords: ['model preset', 'preset', '모델 프리셋', '프리셋'],
    menuKey: 'modelPresetTab',
    tabs: [
      { label: () => language.modelPresetTabPresets },
      { label: () => language.apiKeyManagerMenu, keywords: ['api key', 'credential', 'api 키'] },
      {
        label: () => language.modelPresetTabOptions,
        keywords: ['model options', 'registry', '모델 설정', '레지스트리'],
        sections: [
          { title: () => language.modelPresetGroupRegistry, items: modelPresetRegistryOptionsItems },
          {
            title: () => language.modelPresetBindingGroup,
            target: db => db.defaultModelBinding,
            items: modelPresetBindingItems,
          },
          { title: () => language.modelPresetGroupOther, items: modelPresetOtherOptionsItems },
        ],
      },
    ],
  },
  promptPreset: {
    route: SettingsRoute.PromptPreset,
    label: () => language.promptPresetMenu,
    keywords: ['prompt preset', '프롬프트 프리셋'],
    menuKey: 'promptPreset',
    tabs: [
      {
        label: () => language.presetGeneral,
        sections: [
          {
            title: () => language.basicInfo,
            target: activePromptPreset,
            condition: ({ target }) => !!target,
            items: promptPresetBasicInfoItems,
          },
          { title: () => language.parameters, items: promptPresetParameterItems },
        ],
      },
      {
        label: () => language.prompt,
        keywords: ['prompt block', 'role', 'main prompt', 'jailbreak', 'global note', '프롬프트 블록', '역할'],
      },
      {
        label: () => language.advancedSettings,
        keywords: ['prompt template', '프롬프트 템플릿'],
        sections: [
          { title: () => language.presetPromptProcessing, items: promptPresetProcessingItems },
          { title: () => language.presetToggleAndCustom, items: promptPresetCustomItems },
          { title: () => language.jsonSchema, items: promptPresetJsonSchemaItems },
        ],
      },
      { label: () => language.regexScript, keywords: ['regex', 'regexp', '정규식'] },
    ],
  },
  persona: {
    route: SettingsRoute.Persona,
    label: () => language.persona,
    keywords: ['persona', 'user profile', '페르소나'],
  },
  otherBots: {
    route: SettingsRoute.OtherBots,
    label: () => language.otherBots,
    menuKey: 'otherBots',
    tabs: [
      {
        label: () => language.longTermMemory,
        keywords: ['memory', 'hypa', 'embedding', '장기 기억', '메모리'],
        sections: [
          { title: () => language.HypaMemory, target: hypaPresetSettings, items: hypaGeneralItems },
          hypaSection(() => language.hypaV3Settings.memoryConfigurationLabel, hypaMemoryItems),
          hypaSection(() => language.hypaV3Settings.summaryCreationLabel, hypaSummaryItems),
          hypaSection(() => language.hypaV3Settings.similaritySearchLabel, hypaSearchItems),
          { title: () => language.embedding, items: embeddingItems },
        ],
      },
      {
        label: () => 'TTS',
        keywords: ['tts', 'voice', 'speech', '음성', '보이스', 'fish audio', 'elevenlabs', 'gpt-sovits', 'voicevox'],
        sections: [
          { title: () => 'TTS', items: ttsGeneralItems },
          { title: () => language.ttsSettings, target: ttsPresetSettings, items: ttsPresetItems },
        ],
      },
      {
        label: () => language.imageGeneration,
        keywords: ['image generation', 'stable diffusion', 'novelai', 'comfyui', '이미지 생성'],
        sections: [
          { title: () => language.presets, items: imagePresetItems },
          { title: () => language.imageGenerationDetails, target: imagePresetSettings, items: imageItems },
        ],
      },
      {
        label: () => language.imageSettings.imageReference,
        keywords: ['image reference', 'vibe transfer', 'precise reference', '이미지 참조', '바이브', '레퍼런스'],
        sections: [{ target: db => db.imageReferencePresets?.[0], items: imageReferenceItems }],
      },
    ],
  },
  language: {
    route: SettingsRoute.Language,
    label: () => language.language,
    keywords: ['language', 'translation', '언어', '번역'],
    menuKey: 'language',
    tabs: [
      {
        label: () => language.generalSettings,
        sections: [
          { title: () => language.languageSettingsSection, items: languageAndDisplaySettingsItems },
          { title: () => language.translatorConfigurationSection, items: translatorConfigurationItems },
          { title: () => language.translatorSettingsSection, items: translationBehaviorItems },
        ],
      },
      { label: () => language.translationCache, keywords: ['translation cache', '번역 캐시'] },
    ],
  },
  addon: {
    route: SettingsRoute.Addons,
    label: () => language.addons,
    menuKey: 'addon',
    tabs: [
      { label: () => language.plugin, keywords: ['plugin', '플러그인', 'local URL access', '로컬 주소'] },
      {
        label: () => language.module.plural,
        keywords: ['module', '모듈'],
        sections: [
          {
            items: [
              {
                id: 'module.modelBinding',
                labelKey: 'moduleModelBindingEnable',
                keywords: ['module model binding', 'per-module model', '모듈별 모델', '모듈 모델 바인딩'],
              },
            ],
          },
        ],
      },
      { label: () => 'MCP', keywords: ['mcp', 'model context protocol'] },
    ],
  },
  display: {
    route: SettingsRoute.Display,
    label: () => language.soundAndDisplay,
    menuKey: 'display',
    tabs: [
      {
        label: () => language.theme,
        sections: [
          { title: () => language.normal, items: displayThemeGeneralSettingsItems },
          { title: () => language.colorScheme, items: displayThemePaletteSettingsItems },
          { title: () => language.textColorPalette, items: displayThemeTextPaletteSettingsItems },
        ],
      },
      {
        label: () => language.sectionChatView,
        sections: [
          { title: () => language.text, items: displayChatTextItems },
          { title: () => language.image, items: displayChatImageItems },
        ],
      },
      {
        label: () => language.interfaceTab,
        sections: [
          { title: () => language.sectionHomeList, items: displayHomeItems },
          { title: () => language.sizeAndSpeed, items: displaySizeItems },
          { title: () => language.sectionBlur, items: displayBlurItems },
        ],
      },
      {
        label: () => language.soundAndNotification,
        keywords: ['sound', 'notification', 'volume', '소리', '알림'],
        sections: [
          { title: () => language.groupNotification, items: notificationItems },
          { title: () => language.groupVolume, items: soundVolumeItems },
        ],
      },
    ],
  },
  accessibility: {
    route: SettingsRoute.Accessibility,
    label: () => language.accessibility,
    menuKey: 'accessibility',
    tabs: [
      { label: () => language.accTabEditing, sections: [{ items: accessibilityEditingItems }] },
      { label: () => language.accTabScroll, sections: [{ items: accessibilityScrollItems }] },
      {
        label: () => language.accTabSidebar,
        sections: [
          { title: () => language.accSectionChatPanel, items: accessibilityChatPanelItems },
          { title: () => language.accSectionMenuBar, items: accessibilityMenuBarItems },
        ],
      },
      {
        label: () => language.others,
        sections: [
          { title: () => language.accSectionBehavior, items: accessibilityBehaviorItems },
          { title: () => language.accSectionBrowser, items: accessibilityBrowserItems },
        ],
      },
    ],
  },
  hotkey: {
    route: SettingsRoute.Hotkeys,
    label: () => language.hotkey,
    keywords: ['hotkey', 'shortcut', '단축키', '핫키'],
    menuKey: 'hotkey',
    tabs: [
      {
        label: () => language.sectionChatView,
        sections: [
          { title: () => language.hotkeyChatInput, items: hotkeyChatInputItems },
          { title: () => language.hotkeyToolbar, items: hotkeyItems('toolbar') },
          { title: () => language.accTabSidebar, items: hotkeyItems('sidebar') },
        ],
      },
      {
        label: () => language.hotkeyGlobal,
        sections: [
          { title: () => language.menu, items: hotkeyItems('menu') },
          { title: () => language.hotkeyFeatures, items: hotkeyItems('features') },
        ],
      },
      {
        label: () => language.hotkeyMobile,
        keywords: ['gesture', 'shake', 'finger tap', '제스처', '흔들기', '손가락'],
        sections: [
          { title: () => language.hotkeyTap, items: tapGestureItems },
          { title: () => language.shakeGesture, items: shakeGestureItems },
        ],
      },
    ],
  },
  advanced: {
    route: SettingsRoute.Advanced,
    label: () => language.advancedSettings,
    keywords: ['advanced', 'developer', '고급', '개발자'],
    menuKey: 'advanced',
    tabs: [
      {
        label: () => language.advancedRequestTab,
        sections: [
          { title: () => language.loreBook, items: advancedLorebookItems },
          { title: () => language.usageRequests, items: advancedRequestItems },
        ],
      },
      {
        label: () => language.others,
        sections: [
          { title: () => language.dataDisplay, items: advancedDataDisplayItems },
          {
            title: () => language.laboratory,
            warning: () => language.advancedSettingsWarn,
            items: advancedLaboratoryItems,
          },
        ],
      },
    ],
  },
  inlayGallery: {
    route: SettingsRoute.InlayImageGallery,
    label: () => language.inlayGallery.inlayImageGallery,
    menuKey: 'inlayGallery',
    tabs: [
      { label: () => language.inlayGallery.inlayImageList, keywords: ['inlay image', '인레이 이미지'] },
      {
        label: () => language.inlayGallery.inlayMediaList,
        keywords: ['inlay media', 'video', 'audio', '인레이 미디어'],
      },
      { label: () => language.settings, sections: [{ items: inlayImageSettingsItems }] },
    ],
  },
  remoteAccess: {
    route: SettingsRoute.RemoteAccess,
    label: () => language.connectionManagement,
    keywords: ['remote access', 'network', 'tailscale', '원격 접속', '연결'],
  },
  system: {
    route: SettingsRoute.System,
    label: () => language.storageManagement,
    menuKey: 'system',
    tabs: [
      { label: () => language.systemDashboard, keywords: ['dashboard', 'storage', 'disk', '대시보드', '용량'] },
      {
        label: () => language.systemBackups,
        keywords: ['backup', 'restore', 'export', '백업', '복원', '내보내기'],
        sections: [
          // Search sees the schedule last loaded from the server; the page passes its unsaved edits.
          {
            title: () => language.backupCreateSection,
            target: () => lastBackupSettings.schedule,
            items: backupScheduleItems,
          },
          { items: Object.values(backupActions) },
        ],
      },
      { label: () => language.pluginStorageTab, keywords: ['plugin storage', '플러그인 저장소'] },
    ],
  },
  adminStats: {
    route: SettingsRoute.AdminAndStats,
    label: () => language.adminAndStats,
    menuKey: 'adminStats',
    tabs: [
      { label: () => language.systemLogs, keywords: ['system log', 'error log', '시스템 로그'] },
      { label: () => language.requestLogs, keywords: ['request log', 'api call', '요청 로그', '리퀘스트 로그'] },
      { label: () => language.usage, keywords: ['usage', 'token', 'statistics', '사용량', '통계'] },
    ],
  },
  files: { route: SettingsRoute.Files, label: () => language.files, keywords: ['files', 'assets', '파일'] },
} satisfies Record<string, SettingsPage>

export function settingTabs(page: SettingsPage & { tabs: SettingsTab[] }) {
  return page.tabs.map((tab, value) => ({ label: tab.label(), value }))
}
