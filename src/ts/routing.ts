import { settingsMenu, uiState } from './stores.svelte'

export const SettingsRoute = {
  None: -1,
  OtherBots: 2,
  SoundAndDisplay: 3,
  Display: 3,
  Addons: 4,
  Files: 5,
  Advanced: 6,
  Language: 10,
  Accessibility: 11,
  Persona: 12,
  ModelPreset: 16,
  PromptPreset: 17,
  RemoteAccess: 21,
  System: 22,
  InlayImageGallery: 23,
  AdminAndStats: 24,
  Hotkeys: 25,
  DevPanel: 99,
} as const
export type SettingsRouteValue = (typeof SettingsRoute)[keyof typeof SettingsRoute]
export const AddonSettingsTab = { Plugin: 0, Module: 1, MCP: 2 } as const
export type AddonSettingsTabValue = (typeof AddonSettingsTab)[keyof typeof AddonSettingsTab]
export const StorageManagementTab = { Dashboard: 0, Backups: 1, PluginStorage: 2 } as const
export type StorageManagementTabValue = (typeof StorageManagementTab)[keyof typeof StorageManagementTab]

// Mirrors the tab order in AccessibilitySettings.svelte.
export const AccessibilityTab = { Editing: 0, Scroll: 1, Sidebar: 2, Others: 3 } as const
export type AccessibilityTabValue = (typeof AccessibilityTab)[keyof typeof AccessibilityTab]
export const ModelPresetTab = { Presets: 0, Keys: 1, Options: 2 } as const
export type ModelPresetTabValue = (typeof ModelPresetTab)[keyof typeof ModelPresetTab]

export function openSettings(
  route: SettingsRouteValue,
  storageTab?: StorageManagementTabValue,
  accessibilityTab?: AccessibilityTabValue,
  modelPresetTab?: ModelPresetTabValue,
) {
  settingsMenu.index = route
  if (storageTab !== undefined) settingsMenu.system = storageTab
  if (accessibilityTab !== undefined) settingsMenu.accessibility = accessibilityTab
  if (modelPresetTab !== undefined) settingsMenu.modelPresetTab = modelPresetTab
  if (route === SettingsRoute.AdminAndStats) settingsMenu.adminStats = 0
  uiState.settingsOpen = true
}

export function openAddonSettings(tab: AddonSettingsTabValue = AddonSettingsTab.Plugin) {
  settingsMenu.addon = tab
  openSettings(SettingsRoute.Addons)
}
