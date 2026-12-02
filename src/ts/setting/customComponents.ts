import type { Component } from 'svelte';

import TranslatorPresetSettings from 'src/lib/Setting/Pages/Language/TranslatorPresetSettings.svelte';
import BanCharacterSetSettings from 'src/lib/Setting/Pages/Advanced/BanCharacterSetSettings.svelte';
import InlayCompressButton from 'src/lib/Setting/Pages/Advanced/InlayCompressButton.svelte';
import PrivacyGuardToggle from 'src/lib/Setting/Pages/Advanced/PrivacyGuardToggle.svelte';
import ColorSchemeSelect from 'src/lib/Setting/Pages/Display/ColorSchemeSelect.svelte';
import CustomColorSchemeEditor from 'src/lib/Setting/Pages/Display/CustomColorSchemeEditor.svelte';
import CustomTextThemeEditor from 'src/lib/Setting/Pages/Display/CustomTextThemeEditor.svelte';
import TextThemeSelect from 'src/lib/Setting/Pages/Display/TextThemeSelect.svelte';
import CustomBackgroundToggle from 'src/lib/Setting/Pages/Display/CustomBackgroundToggle.svelte';
import NullableTextColorToggle from 'src/lib/Setting/Pages/Display/NullableTextColorToggle.svelte';
import NotificationToggle from 'src/lib/Setting/Pages/Display/NotificationToggle.svelte';
import PromptEditorSection from 'src/lib/Setting/Pages/PromptPreset/PromptEditorSection.svelte';
import ModelRegistryRefresh from 'src/lib/Setting/Pages/Model/ModelRegistryRefresh.svelte';
import ModelProviderFilter from 'src/lib/Setting/Pages/Model/ModelProviderFilter.svelte';

export const customComponents: Record<string, Component<any>> = {
    'TranslatorPresetSettings': TranslatorPresetSettings,
    'BanCharacterSetSettings': BanCharacterSetSettings,
    'InlayCompressButton': InlayCompressButton,
    'PrivacyGuardToggle': PrivacyGuardToggle,
    'ColorSchemeSelect': ColorSchemeSelect,
    'CustomColorSchemeEditor': CustomColorSchemeEditor,
    'CustomTextThemeEditor': CustomTextThemeEditor,
    'TextThemeSelect': TextThemeSelect,
    'CustomBackgroundToggle': CustomBackgroundToggle,
    'NullableTextColorToggle': NullableTextColorToggle,
    'NotificationToggle': NotificationToggle,
    'PromptEditorSection': PromptEditorSection,
    'ModelRegistryRefresh': ModelRegistryRefresh,
    'ModelProviderFilter': ModelProviderFilter,
} as const;

export type CustomComponentId = keyof typeof customComponents;

export interface CustomComponentProps {
    [key: string]: unknown;
}
