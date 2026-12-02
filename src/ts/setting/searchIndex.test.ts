// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ModelPresetTab, openSettings, SettingsRoute } from '../routing';
import { DBState, settingsMenu, uiState } from '../stores.svelte';
import { navigateToSearchResult, searchSettings } from './searchIndex';

describe('settings search', () => {
    it('indexes declarative setting keywords with their tab target', () => {
        const result = searchSettings('regenerate', { db: DBState.db })
            .find((entry) => entry.itemId === 'acc.confirmReroll');

        expect(result).toMatchObject({
            route: SettingsRoute.Accessibility,
            subTab: 0,
            rank: 1,
        });
    });

    it('opens settings on the sub-tab of a manifest search result', () => {
        navigateToSearchResult(searchSettings('translation cache', { db: DBState.db })[0]);

        expect(uiState.settingsOpen).toBe(true);
        expect(settingsMenu.index).toBe(SettingsRoute.Language);
        expect(settingsMenu.language).toBe(1);
    });

    it('deep-links to model preset options through the shared router', () => {
        openSettings(
            SettingsRoute.ModelPreset,
            undefined,
            undefined,
            ModelPresetTab.Options,
        );

        expect(settingsMenu.index).toBe(SettingsRoute.ModelPreset);
        expect(settingsMenu.modelPresetTab).toBe(ModelPresetTab.Options);
    });
});
