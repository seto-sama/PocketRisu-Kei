<script lang="ts">
    import {
        AccessibilityIcon,
        ActivityIcon,
        PackageIcon,
        CogIcon,
        ContactIcon,
        FlaskConicalIcon,
        ImageIcon,
        KeyboardIcon,
        LanguagesIcon,
        MonitorIcon,
        MonitorSmartphoneIcon,
        SailboatIcon,
        ScrollTextIcon,
        SearchIcon,
        CircleXIcon,
        FileBoxIcon,
        ArchiveIcon,
    } from '@lucide/svelte'
    import { language } from 'src/lang'
    import DisplaySettings from './Pages/DisplaySettings.svelte'
    import ModelPresetSettings from './Pages/Model/ModelPresetSettings.svelte'
    import PromptPresetSettings from './Pages/PromptPresetSettings.svelte'
    import OtherBotSettings from './Pages/OtherBotSettings.svelte'
    import FilesSettings from './Pages/FilesSettings.svelte'
    import AdvancedSettings from './Pages/AdvancedSettings.svelte'
    import StorageManagementSettings from './Pages/StorageManagementSettings.svelte'
    import AdminStatsSettings from './Pages/AdminStatsSettings.svelte'
    import { additionalSettingsMenu, settingsMenu, uiState, DBState } from 'src/ts/stores.svelte'
    import LanguageSettings from './Pages/LanguageSettings.svelte'
    import AccessibilitySettings from './Pages/AccessibilitySettings.svelte'
    import HotkeySettings from './Pages/HotkeySettings.svelte'
    import PersonaSettings from './Pages/PersonaSettings.svelte'
    import InlayImageGallery from './Pages/InlayImageGallery.svelte'
    import RemoteAccessSettings from './Pages/RemoteAccessSettings.svelte'
    import PluginDefinedIcon from '../Others/PluginDefinedIcon.svelte'
    import DevPanel from 'src/lib/_dev/DevPanel.svelte'
    import AddonSettings from './Pages/AddonSettings.svelte'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import SortableList from '../UI/components/SortableList.svelte'
    import SettingsSearch from './SettingsSearch.svelte'
    import { normalizeSettingsMenuOrder, settingsMenuKey, SETTINGS_MENU_SEARCH } from 'src/ts/settingsMenuOrder'
    import { SettingsRoute } from 'src/ts/routing'
    import { mdViewport } from 'src/ts/gui/breakpoints'

    // The localStorage flag gates both dev panel entry points; changes require a reload.
    const devPanelEnabled = typeof localStorage !== 'undefined' && localStorage.getItem('risu-dev-panel') === '1'
    let searchOpen = $state(false)
    let suppressMenuClick = $state(false)

    const settingsMenuItems = $derived([
        { key: SETTINGS_MENU_SEARCH, index: null, icon: SearchIcon, label: language.searchSettingsButton },
        {
            key: settingsMenuKey(SettingsRoute.ModelPreset),
            index: SettingsRoute.ModelPreset,
            icon: FileBoxIcon,
            label: language.modelPresetMenu,
        },
        {
            key: settingsMenuKey(SettingsRoute.PromptPreset),
            index: SettingsRoute.PromptPreset,
            icon: ScrollTextIcon,
            label: language.promptPresetMenu,
        },
        {
            key: settingsMenuKey(SettingsRoute.Persona),
            index: SettingsRoute.Persona,
            icon: ContactIcon,
            label: language.persona,
        },
        {
            key: settingsMenuKey(SettingsRoute.OtherBots),
            index: SettingsRoute.OtherBots,
            icon: SailboatIcon,
            label: language.otherBots,
        },
        {
            key: settingsMenuKey(SettingsRoute.Language),
            index: SettingsRoute.Language,
            icon: LanguagesIcon,
            label: language.language,
        },
        {
            key: settingsMenuKey(SettingsRoute.Addons),
            index: SettingsRoute.Addons,
            icon: PackageIcon,
            label: language.addons,
        },
        {
            key: settingsMenuKey(SettingsRoute.Display),
            index: SettingsRoute.Display,
            icon: MonitorIcon,
            label: language.soundAndDisplay,
        },
        {
            key: settingsMenuKey(SettingsRoute.Accessibility),
            index: SettingsRoute.Accessibility,
            icon: AccessibilityIcon,
            label: language.accessibility,
        },
        {
            key: settingsMenuKey(SettingsRoute.Hotkeys),
            index: SettingsRoute.Hotkeys,
            icon: KeyboardIcon,
            label: language.hotkey,
        },
        {
            key: settingsMenuKey(SettingsRoute.Advanced),
            index: SettingsRoute.Advanced,
            icon: ActivityIcon,
            label: language.advancedSettings,
        },
        {
            key: settingsMenuKey(SettingsRoute.InlayImageGallery),
            index: SettingsRoute.InlayImageGallery,
            icon: ImageIcon,
            label: language.inlayGallery.inlayImageGallery,
        },
        {
            key: settingsMenuKey(SettingsRoute.RemoteAccess),
            index: SettingsRoute.RemoteAccess,
            icon: MonitorSmartphoneIcon,
            label: language.connectionManagement,
        },
        {
            key: settingsMenuKey(SettingsRoute.System),
            index: SettingsRoute.System,
            icon: ArchiveIcon,
            label: language.storageManagement,
        },
        {
            key: settingsMenuKey(SettingsRoute.AdminAndStats),
            index: SettingsRoute.AdminAndStats,
            icon: CogIcon,
            label: language.adminAndStats,
        },
    ])
    const settingsMenuItemsByKey = $derived(new Map(settingsMenuItems.map(item => [item.key, item])))
    const settingsMenuOrder = $derived(normalizeSettingsMenuOrder(DBState.db.settingsMenuOrder))
    const visibleSettingsMenuItems = $derived(
        settingsMenuOrder.map(key => settingsMenuItemsByKey.get(key)).filter(item => item !== undefined),
    )

    function selectMenu(index: number) {
        settingsMenu.index = index
        if (index === SettingsRoute.System) settingsMenu.system = 0
        if (index === SettingsRoute.AdminAndStats) settingsMenu.adminStats = 0
    }
    function reorderSettingsMenu(orderedKeys: string[]) {
        DBState.db.settingsMenuOrder = normalizeSettingsMenuOrder(orderedKeys)
    }
    function endMenuDrag() {
        setTimeout(() => {
            suppressMenuClick = false
        }, 0)
    }
    if (mdViewport.current && settingsMenu.index === -1) {
        settingsMenu.index = 16
    }
</script>

<div class="setting-bg h-full w-full flex justify-center rs-setting-cont">
    <div class="h-full max-w-4xl w-full flex relative rs-setting-cont-2">
        {#if mdViewport.current || settingsMenu.index === -1}
            <div
                class="flex h-full flex-col bg-darkbg p-4 pt-8 gap-2 overflow-y-auto relative rs-setting-cont-3 shrink-0"
                class:w-full={!mdViewport.current}
            >
                <IconButtonGroup
                    size="lg"
                    direction="vertical"
                    className="w-full gap-2 [&>button]:w-full [&>button]:rounded-md [&>button]:justify-start [&>button]:gap-[var(--icon-label-gap)] [&>div]:w-full"
                >
                    <SortableList
                        className="w-full flex flex-col gap-2 [&>button]:w-full [&>button]:rounded-md [&>button]:justify-start [&>button]:gap-[var(--icon-label-gap)]"
                        onReorder={reorderSettingsMenu}
                        onDragStart={() => {
                            suppressMenuClick = true
                        }}
                        onDragEnd={endMenuDrag}
                    >
                        {#each visibleSettingsMenuItems as item (item.key)}
                            <button
                                data-sortable-key={item.key}
                                class="flex items-center risu-interactive-foreground"
                                class:text-maintext={settingsMenu.index === item.index}
                                class:text-subtext={settingsMenu.index !== item.index}
                                onclick={() => {
                                    if (suppressMenuClick) return
                                    if (item.index === null) searchOpen = true
                                    else selectMenu(item.index)
                                }}
                            >
                                <item.icon />
                                <span>{item.label}</span>
                            </button>
                        {/each}
                    </SortableList>
                    {#if devPanelEnabled}
                        <button
                            class="flex items-center risu-interactive-foreground"
                            class:text-maintext={settingsMenu.index === 99}
                            class:text-subtext={settingsMenu.index !== 99}
                            onclick={() => {
                                settingsMenu.index = 99
                            }}
                        >
                            <FlaskConicalIcon />
                            <span>Dev Panel</span>
                        </button>
                    {/if}
                    {#if additionalSettingsMenu.length > 0}
                        <div class="border-t border-selected mt-2 pt-2">
                            <span class="text-subtext text-xs ml-1">{language.plugin}</span>
                        </div>
                    {/if}
                    {#each additionalSettingsMenu as menu}
                        <button
                            class="flex items-center risu-interactive-foreground text-subtext"
                            onclick={() => {
                                menu.callback()
                            }}
                        >
                            <PluginDefinedIcon ico={menu} />
                            <span>{menu.name}</span>
                        </button>
                    {/each}
                </IconButtonGroup>
                {#if !mdViewport.current}
                    <button
                        data-risu-dialog-close
                        class="absolute top-2 right-2 risu-interactive-accent text-maintext"
                        onclick={() => {
                            uiState.settingsOpen = false
                        }}
                    >
                        <CircleXIcon size={DBState.db.settingsCloseButtonSize} />
                    </button>
                {/if}
            </div>
        {/if}
        {#if mdViewport.current || settingsMenu.index !== -1}
            <button
                data-risu-dialog-close
                class="absolute z-10 top-2 right-2 risu-interactive-accent text-maintext"
                onclick={() => {
                    if (mdViewport.current) {
                        uiState.settingsOpen = false
                    } else {
                        settingsMenu.index = -1
                    }
                }}
            >
                <CircleXIcon size={DBState.db.settingsCloseButtonSize} />
            </button>
            {#key settingsMenu.index}
                <div
                    class="grow py-6 px-4 flex flex-col text-maintext overflow-y-auto relative rs-setting-cont-4 risu-list-action-scroll-root risu-surface-light min-w-0"
                >
                    <div class="w-full max-w-2xl mx-auto flex flex-col">
                        {#if settingsMenu.index === 2}
                            <OtherBotSettings />
                        {:else if settingsMenu.index === 3}
                            <DisplaySettings />
                        {:else if settingsMenu.index === 4}
                            <AddonSettings />
                        {:else if settingsMenu.index === 5}
                            <FilesSettings />
                        {:else if settingsMenu.index === 6}
                            <AdvancedSettings />
                        {:else if settingsMenu.index === 10}
                            <LanguageSettings />
                        {:else if settingsMenu.index === 11}
                            <AccessibilitySettings />
                        {:else if settingsMenu.index === 25}
                            <HotkeySettings />
                        {:else if settingsMenu.index === 12}
                            <PersonaSettings />
                        {:else if settingsMenu.index === 16}
                            <ModelPresetSettings />
                        {:else if settingsMenu.index === 17}
                            <PromptPresetSettings />
                        {:else if settingsMenu.index === 23}
                            <InlayImageGallery />
                        {:else if settingsMenu.index === 21}
                            <RemoteAccessSettings />
                        {:else if settingsMenu.index === 22}
                            <StorageManagementSettings />
                        {:else if settingsMenu.index === 24}
                            <AdminStatsSettings />
                        {:else if settingsMenu.index === 99 && devPanelEnabled}
                            <DevPanel />
                        {/if}
                    </div>
                </div>
            {/key}
        {/if}
    </div>
</div>
<SettingsSearch bind:open={searchOpen} />

<style>
    .setting-bg {
        background: linear-gradient(to right, var(--risu-theme-darkbg) 50%, var(--risu-theme-lightbg) 50%);
    }
</style>
