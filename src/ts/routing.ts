// Named constants for Settings.svelte's numeric menu indices; update this map when adding a page there.

import { settingsMenu, uiState } from "./stores.svelte";

export const SettingsRoute = {
    None: -1 as const,
    OtherBots: 2 as const,
    SoundAndDisplay: 3 as const,
    Display: 3 as const,
    Addons: 4 as const,
    Files: 5 as const,
    Advanced: 6 as const,
    Language: 10 as const,
    Accessibility: 11 as const,
    Persona: 12 as const,
    ModelPreset: 16 as const,
    PromptPreset: 17 as const,
    RemoteAccess: 21 as const,
    System: 22 as const,
    InlayImageGallery: 23 as const,
    AdminAndStats: 24 as const,
    Hotkeys: 25 as const,
    DevPanel: 99 as const,
} as const;

export type SettingsRouteValue = (typeof SettingsRoute)[keyof typeof SettingsRoute];

export const AddonSettingsTab = {
    Plugin: 0 as const,
    Module: 1 as const,
    MCP: 2 as const,
} as const;

export type AddonSettingsTabValue = (typeof AddonSettingsTab)[keyof typeof AddonSettingsTab];

export const StorageManagementTab = {
    Dashboard: 0 as const,
    Backups: 1 as const,
    PluginStorage: 2 as const,
} as const;

export type StorageManagementTabValue = (typeof StorageManagementTab)[keyof typeof StorageManagementTab];

// Mirrors the tab order in AccessibilitySettings.svelte.
export const AccessibilityTab = {
    Editing: 0 as const,
    Scroll: 1 as const,
    Sidebar: 2 as const,
    Others: 3 as const,
} as const;

export type AccessibilityTabValue = (typeof AccessibilityTab)[keyof typeof AccessibilityTab];

export const ModelPresetTab = {
    Presets: 0 as const,
    Keys: 1 as const,
    Options: 2 as const,
} as const;

export type ModelPresetTabValue = (typeof ModelPresetTab)[keyof typeof ModelPresetTab];

export function openSettings(
    route: SettingsRouteValue,
    storageTab?: StorageManagementTabValue,
    accessibilityTab?: AccessibilityTabValue,
    modelPresetTab?: ModelPresetTabValue,
) {
    settingsMenu.index = route;
    if (storageTab !== undefined) {
        settingsMenu.system = storageTab;
    }
    if (accessibilityTab !== undefined) {
        settingsMenu.accessibility = accessibilityTab;
    }
    if (modelPresetTab !== undefined) {
        settingsMenu.modelPresetTab = modelPresetTab;
    }
    if (route === SettingsRoute.AdminAndStats) {
        settingsMenu.adminStats = 0;
    }
    uiState.settingsOpen = true;
}

export function openAddonSettings(tab: AddonSettingsTabValue = AddonSettingsTab.Plugin) {
    settingsMenu.addon = tab;
    openSettings(SettingsRoute.Addons);
}
