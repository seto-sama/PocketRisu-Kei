<script lang="ts">
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { ArrowLeftIcon, CopyIcon, PlusIcon, RefreshCwIcon, TrashIcon, TriangleAlertIcon } from '@lucide/svelte'
    import SettingPage from '../../../UI/components/SettingPage.svelte'
    import Alert from '../../../UI/components/Alert.svelte'
    import SettingTabs from '../../../UI/components/SettingTabs.svelte'
    import Button from '../../../UI/components/Button.svelte'
    import ActionBar from '../../../UI/components/ActionBar.svelte'
    import IconButton from '../../../UI/components/IconButton.svelte'
    import IconButtonGroup from '../../../UI/components/IconButtonGroup.svelte'
    import Tooltip from '../../../UI/components/Tooltip.svelte'
    import SortableList from '../../../UI/components/SortableList.svelte'
    import SchemaFormRenderer from '../../../UI/components/SchemaFormRenderer.svelte'
    import SchemaFieldRenderer from '../../../UI/components/SchemaFieldRenderer.svelte'
    import Textarea from '../../../UI/components/Textarea.svelte'
    import SettingLayout from '../../Wrappers/SettingLayout.svelte'
    import SettingRow from '../../Wrappers/SettingRow.svelte'
    import Switch from '../../../UI/components/Switch.svelte'
    import NumberInput from '../../../UI/components/NumberInput.svelte'
    import Select from '../../../UI/components/Select.svelte'
    import SelectOption from '../../../UI/components/SelectOption.svelte'
    import type { RegistryFieldSchema, RegistryTokenizer, RegistryUiField } from 'src/ts/preset/types'
    import { tokenizerList } from 'src/ts/tokenizer'
    import ModelPresetBasicInfo from './ModelPresetBasicInfo.svelte'
    import ApiKeyPoolManager from './ApiKeyPoolManager.svelte'
    import ModelPresetOptions from './ModelPresetOptions.svelte'
    import { language } from 'src/lang'
    import { DBState, settingsMenu, overlayState } from 'src/ts/stores.svelte'
    import { alertConfirm, notifySuccess, notifyWarning } from 'src/ts/alert.svelte'
    import { testModelPreset, type ModelPresetTestResult } from 'src/ts/process/request/request'
    import {
        getOfficialRegistry,
        getOfficialRegistryId,
        getPresetUpdateStatus,
        isOfficialRegistryId,
        syncRemoteRegistry,
    } from 'src/ts/preset/registry'
    import { refreshModelPresetProfile, type ModelPresetProfileRefreshTarget } from 'src/ts/preset/profileUpdate'
    import {
        buildPluginRegistry,
        listPluginModels,
        PLUGIN_REGISTRY_ID,
        pluginPresetAbilityDefaults,
    } from 'src/ts/preset/pluginModels'
    import { v3ProviderModels } from 'src/ts/plugins/apiV3/providerModels.svelte'
    import { compileModelPreset } from 'src/ts/preset/runtime/compilePreset'
    import { GEMINI_CACHE_DEFAULTS } from 'src/ts/preset/cache/geminiContextCache'
    import { clonePresetWithNewId, duplicatePresetItem, removePresetItem } from 'src/ts/preset/collection'
    import { withPresetUndo } from 'src/ts/preset/undo'
    import { onMount } from 'svelte'

    let editingId = $state<string | null>(null)
    let submenu = $state(0)

    let testMessage = $state(language.modelPresetTestDefault)
    let testing = $state<AbortController | null>(null)
    let testResult = $state<ModelPresetTestResult | null>(null)
    let suppressPresetClick = $state(false)
    let refreshingAllPresets = $state(false)

    onMount(() => {
        void syncRemoteRegistry()
    })

    const editingPreset = $derived(editingId ? (DBState.db.modelPresets.find(p => p.id === editingId) ?? null) : null)
    const editingCompiled = $derived.by(() => {
        if (!editingPreset) return undefined
        try {
            return compileModelPreset(editingPreset)
        } catch {
            return undefined
        }
    })
    const editingAdapterKind = $derived(editingCompiled?.adapterKind)

    $effect(() => {
        if (editingId && !editingPreset) {
            editingId = null
        }
    })

    const declaresVision = $derived((editingPreset?.profileSnapshot.capabilities ?? []).includes('vision'))
    const showImageInputToggle = $derived(editingCompiled?.availability.vision === true && !declaresVision)
    const showVisionQuality = $derived(
        (declaresVision || editingPreset?.imageInput === true) && editingCompiled?.features.vision === true,
    )
    const visionQualityOptions = $derived([
        'auto',
        'low',
        ...(editingAdapterKind === 'google-gemini' ? ['medium'] : []),
        'high',
    ])
    const showFoldToggles = $derived(editingCompiled?.behavior.canFoldSystemPrompt === true)
    const showToolUseToggle = $derived(editingCompiled?.availability.tools === true)
    const showCacheSection = $derived(editingCompiled?.availability.cache === true)
    const showAnthropicRequestControls = $derived(
        editingAdapterKind === 'anthropic-messages' && editingPreset?.profileSnapshot.providerBaseId === 'anthropic',
    )

    const maxContextLimit = $derived.by(() => {
        const catalogLimit = editingPreset?.profileSnapshot.limits?.contextWindowTokens
        return catalogLimit && catalogLimit > 0 ? catalogLimit : 256000
    })
    const defaultMaxContext = $derived(Math.min(DBState.db.modelPresetDefaultMaxContext ?? 65000, maxContextLimit))
    // Rendered by the registry field renderer so it shares the max output slider row.
    const maxContextField = $derived<RegistryFieldSchema>({
        key: 'maxContext',
        type: 'integer',
        label: 'Max Context Size',
        labelKey: 'maxContextSize',
        helpKey: 'maxContextSize',
        default: defaultMaxContext,
        min: 1,
        max: maxContextLimit,
        step: 1,
    })
    const maxContextUiField = $derived<RegistryUiField>({
        key: 'maxContext',
        widget: 'slider',
        visibility: 'basic',
        layout: 'row',
        disableable: true,
        placeholder: String(defaultMaxContext),
    })

    type PresetToggleKey =
        | 'foldSystemPrompt'
        | 'keepFirstSystemPrompt'
        | 'alternateRole'
        | 'startWithUserInput'
        | 'imageInput'
        | 'toolUse'
        | 'claude1HourCaching'
        | 'claudeBatching'

    $effect(() => {
        if (overlayState.modelPresetEditId) {
            editingId = overlayState.modelPresetEditId
            submenu = 0
            overlayState.modelPresetEditId = null
        }
    })

    function duplicate(index: number) {
        const result = duplicatePresetItem(DBState.db.modelPresets, index, src => {
            const copy = clonePresetWithNewId(src)
            copy.name = `${src.name} ${language.copy}`
            copy.createdAt = Date.now()
            copy.updatedAt = Date.now()
            return copy
        })
        if (!result.item) return
        DBState.db.modelPresets = result.items
        editingId = result.item.id
        notifySuccess(language.presetDuplicated)
    }

    async function remove(id: string) {
        const preset = DBState.db.modelPresets.find(preset => preset.id === id)
        if (!preset) return
        const ok = await alertConfirm(language.deleteConfirm(preset.name))
        if (!ok) return
        const result = removePresetItem(DBState.db.modelPresets, -1, id, 0)
        if (!result.changed) return
        withPresetUndo(['modelPresets'], () => {
            DBState.db.modelPresets = result.items
            editingId = null
        })
    }

    function endPresetDrag() {
        setTimeout(() => {
            suppressPresetClick = false
        }, 0)
    }

    function createNew() {
        overlayState.modelProfileReplaceTarget = null
        overlayState.modelProfileBrowserOpen = true
    }

    async function refreshAllPresetProfiles() {
        if (refreshingAllPresets) return
        if (!(await alertConfirm(language.modelPresetRefreshAllConfirm))) return

        refreshingAllPresets = true
        try {
            // UI-only profile revisions may keep the catalog version markers.
            const syncResult = await syncRemoteRegistry(true)
            const officialRegistry = getOfficialRegistry()
            const officialRegistryId = getOfficialRegistryId()
            const pluginRegistry = buildPluginRegistry(
                listPluginModels(v3ProviderModels),
                language.pluginModelProfileDescription,
            )
            const now = Date.now()
            let updatedCount = 0
            let skippedCount = 0

            DBState.db.modelPresets = DBState.db.modelPresets.map(preset => {
                let target: ModelPresetProfileRefreshTarget | undefined
                const source = preset.sourceProfile

                if (source?.registryId) {
                    const official = isOfficialRegistryId(source.registryId)
                    const registry = official ? officialRegistry : DBState.db.modelProfileRegistryCache
                    if (registry) {
                        target = {
                            registry,
                            registryId: official ? officialRegistryId : source.registryId,
                            profileId: source.profileId,
                        }
                    }
                } else if (preset.profileSnapshot.adapterKind === 'plugin') {
                    target = {
                        registry: pluginRegistry,
                        registryId: PLUGIN_REGISTRY_ID,
                        profileId: preset.profileSnapshot.profileId,
                        transient: true,
                    }
                } else {
                    // Presets created before sourceProfile only have the snapshot profile ID.
                    const profileId = preset.profileSnapshot.profileId
                    if (officialRegistry.registries[officialRegistryId]?.profiles?.[profileId]) {
                        target = {
                            registry: officialRegistry,
                            registryId: officialRegistryId,
                            profileId,
                        }
                    } else {
                        const customRegistry = DBState.db.modelProfileRegistryCache
                        const customRegistryId = customRegistry
                            ? Object.keys(customRegistry.registries).find(
                                  registryId => !!customRegistry.registries[registryId]?.profiles?.[profileId],
                              )
                            : undefined
                        if (customRegistry && customRegistryId) {
                            target = {
                                registry: customRegistry,
                                registryId: customRegistryId,
                                profileId,
                            }
                        }
                    }
                }

                if (!target) {
                    skippedCount += 1
                    return preset
                }

                try {
                    const refreshed = refreshModelPresetProfile(preset, target, { now: () => now })
                    if (!refreshed) {
                        skippedCount += 1
                        return preset
                    }
                    updatedCount += 1
                    return target.transient
                        ? {
                              ...refreshed.preset,
                              ...pluginPresetAbilityDefaults(
                                  refreshed.preset.profileSnapshot.modelId,
                                  v3ProviderModels,
                              ),
                          }
                        : refreshed.preset
                } catch {
                    skippedCount += 1
                    return preset
                }
            })

            const descriptions = [
                skippedCount > 0 ? language.modelPresetRefreshAllSkipped.replace('{count}', String(skippedCount)) : '',
                !syncResult.ok ? language.modelPresetRefreshAllSyncFailed : '',
            ].filter(Boolean)

            if (updatedCount > 0) {
                notifySuccess(
                    language.modelPresetRefreshAllSuccess.replace('{count}', String(updatedCount)),
                    descriptions.length > 0 ? { description: descriptions.join(' ') } : undefined,
                )
            } else {
                notifyWarning(language.modelPresetRefreshAllNone, {
                    description: descriptions.join(' ') || undefined,
                })
            }
        } finally {
            refreshingAllPresets = false
        }
    }

    $effect(() => {
        void editingId
        testResult = null
        return () => {
            testing?.abort()
            testing = null
        }
    })

    async function runTest() {
        if (!editingPreset || testing || testMessage.trim().length === 0) return
        const controller = new AbortController()
        testing = controller
        testResult = null
        const result = await testModelPreset(editingPreset, testMessage, controller.signal).catch(err => ({
            ok: false,
            message: err instanceof Error ? err.message : String(err),
            latencyMs: 0,
        }))
        if (controller.signal.aborted) return
        testResult = result
        testing = null
    }
</script>

<SettingPage title={language.modelPresetMenu}>
    {#if editingId}
        <Button
            data-risu-dialog-close
            variant="ghost"
            size="sm"
            className="mb-4 self-start"
            onclick={() => {
                editingId = null
            }}
        >
            <ArrowLeftIcon />
            <span class="ml-1">{language.backToList}</span>
        </Button>

        <SettingTabs
            tabs={[
                { label: language.basicInfo, value: 0 },
                { label: language.basicSettings, value: 1 },
                { label: language.advancedSettings, value: 2 },
                { label: language.modelPresetTabTest, value: 3 },
            ]}
            bind:selected={submenu}
        />

        {#if editingPreset}
            {#if submenu === 0}
                <ModelPresetBasicInfo preset={editingPreset} onDelete={remove} />
            {:else if submenu === 1}
                {#snippet maxContextRow()}
                    <SchemaFieldRenderer
                        schemaField={maxContextField}
                        uiField={maxContextUiField}
                        userValues={editingPreset as unknown as Record<string, unknown>}
                    />
                {/snippet}
                <SchemaFormRenderer
                    schema={editingPreset.profileSnapshot.schema}
                    uiSchema={editingPreset.profileSnapshot.uiSchema}
                    userValues={editingPreset.userValues}
                    visibility="basic"
                    preset={editingPreset}
                    leading={{ groupId: 'generation', content: maxContextRow }}
                />
            {:else if submenu === 2}
                {#snippet presetSwitch(key: PresetToggleKey, title: string, description: string)}
                    <SettingRow {title} {description}>
                        {#snippet control()}
                            <Switch
                                checked={!!editingPreset[key]}
                                ariaLabel={title}
                                onCheckedChange={value => {
                                    editingPreset[key] = value
                                }}
                            />
                        {/snippet}
                    </SettingRow>
                {/snippet}
                {#snippet numberRow(
                    title: string,
                    description: string,
                    placeholder: number,
                    value: number | undefined,
                    set: (value: number | undefined) => void,
                )}
                    <SettingRow {title} {description}>
                        {#snippet control()}
                            <NumberInput
                                bind:value={() => value, set}
                                min={1}
                                allowEmpty
                                placeholder={String(placeholder)}
                                size="sm"
                                className="w-24"
                            />
                        {/snippet}
                    </SettingRow>
                {/snippet}

                <SettingLayout variant="section" title={language.modelPresetFeaturesGroup} first>
                    <div class="[&>*:first-child]:border-t-0">
                        {#if showFoldToggles}
                            {@render presetSwitch(
                                'foldSystemPrompt',
                                language.systemRoleReplacement,
                                language.help.modelPresetFoldSystemHelp,
                            )}
                            {#if editingPreset.foldSystemPrompt}
                                {@render presetSwitch(
                                    'keepFirstSystemPrompt',
                                    language.modelPresetKeepFirstSystem,
                                    language.help.modelPresetKeepFirstSystemHelp,
                                )}
                            {/if}
                        {/if}
                        {@render presetSwitch(
                            'alternateRole',
                            language.modelPresetAlternateRole,
                            language.help.modelPresetAlternateRoleHelp,
                        )}
                        {@render presetSwitch(
                            'startWithUserInput',
                            language.modelPresetStartWithUser,
                            language.help.modelPresetStartWithUserHelp,
                        )}
                        {#if showImageInputToggle}
                            {@render presetSwitch(
                                'imageInput',
                                language.modelPresetImageInput,
                                language.help.modelPresetImageInputHelp,
                            )}
                        {/if}
                        {#if showVisionQuality}
                            <SettingRow title={language.gptVisionQuality} description={language.help.gptVisionQuality}>
                                {#snippet control()}
                                    <Select
                                        className="w-(--risu-control-width)"
                                        size="sm"
                                        bind:value={
                                            () => editingPreset.gptVisionQuality ?? 'auto',
                                            value => {
                                                editingPreset.gptVisionQuality =
                                                    value as typeof editingPreset.gptVisionQuality
                                            }
                                        }
                                    >
                                        {#each visionQualityOptions as option (option)}
                                            <SelectOption value={option}>
                                                {option[0].toUpperCase() + option.slice(1)}
                                            </SelectOption>
                                        {/each}
                                    </Select>
                                {/snippet}
                            </SettingRow>
                        {/if}
                        {#if showToolUseToggle}
                            {@render presetSwitch(
                                'toolUse',
                                language.modelPresetToolUse,
                                language.help.modelPresetToolUseHelp,
                            )}
                        {/if}
                    </div>
                </SettingLayout>

                {#if showAnthropicRequestControls}
                    <SettingLayout variant="section" title={language.modelPresetControlsGroup}>
                        <div class="[&>*:first-child]:border-t-0">
                            {@render presetSwitch(
                                'claude1HourCaching',
                                language.claude1HourCaching,
                                language.help.claude1HourCaching,
                            )}
                            {@render presetSwitch(
                                'claudeBatching',
                                language.claudeBatching,
                                language.help.claudeBatching,
                            )}
                        </div>
                    </SettingLayout>
                {/if}

                {#if showCacheSection}
                    <SettingLayout variant="section" title={language.modelPresetCacheSection}>
                        <div class="[&>*:first-child]:border-t-0">
                            <SettingRow
                                title={language.modelPresetCacheEnable}
                                description={language.help.modelPresetCacheEnableHelp}
                            >
                                {#snippet control()}
                                    <Switch
                                        checked={!!editingPreset.promptCaching?.enabled}
                                        ariaLabel={language.modelPresetCacheEnable}
                                        onCheckedChange={enabled => {
                                            editingPreset.promptCaching = { ...editingPreset.promptCaching, enabled }
                                        }}
                                    />
                                {/snippet}
                            </SettingRow>
                            {#if editingPreset.promptCaching?.enabled}
                                {const caching = $derived(editingPreset.promptCaching)}
                                {@render numberRow(
                                    language.modelPresetCacheTtl,
                                    language.help.modelPresetCacheTtlHelp,
                                    GEMINI_CACHE_DEFAULTS.ttlSec,
                                    caching.ttlSec,
                                    value => {
                                        caching.ttlSec = value
                                    },
                                )}
                                <SettingRow
                                    title={language.modelPresetCacheExtend}
                                    description={language.help.modelPresetCacheExtendHelp}
                                >
                                    {#snippet control()}
                                        <Switch
                                            checked={caching.extendTtlOnHit ?? GEMINI_CACHE_DEFAULTS.extendTtlOnHit}
                                            ariaLabel={language.modelPresetCacheExtend}
                                            onCheckedChange={value => {
                                                caching.extendTtlOnHit = value
                                            }}
                                        />
                                    {/snippet}
                                </SettingRow>
                                {@render numberRow(
                                    language.modelPresetCacheMinTokens,
                                    language.help.modelPresetCacheMinTokensHelp,
                                    GEMINI_CACHE_DEFAULTS.minPromptTokens,
                                    caching.minPromptTokens,
                                    value => {
                                        caching.minPromptTokens = value
                                    },
                                )}
                                {@render numberRow(
                                    language.modelPresetCacheGrowth,
                                    language.help.modelPresetCacheGrowthHelp,
                                    GEMINI_CACHE_DEFAULTS.growthTokens,
                                    caching.growthTokens,
                                    value => {
                                        caching.growthTokens = value
                                    },
                                )}
                            {/if}
                        </div>
                        <Alert variant="warning" className="mt-1 break-keep">
                            {#snippet icon()}<TriangleAlertIcon />{/snippet}
                            {language.modelPresetCachePluginWarning}
                        </Alert>
                    </SettingLayout>
                {/if}

                <SchemaFormRenderer
                    schema={editingPreset.profileSnapshot.schema}
                    uiSchema={editingPreset.profileSnapshot.uiSchema}
                    userValues={editingPreset.userValues}
                    visibility="advanced"
                    first={false}
                    preset={editingPreset}
                />

                <SettingLayout variant="section" title={language.modelPresetOtherGroup}>
                    <div class="[&>*:first-child]:border-t-0">
                        <SettingRow
                            title={language.tokenizerOverride}
                            description={language.help.tokenizerOverrideHelp}
                        >
                            {#snippet control()}
                                <Select
                                    className="w-(--risu-control-width)"
                                    size="sm"
                                    bind:value={
                                        () => editingPreset.tokenizerOverride ?? '',
                                        value => {
                                            editingPreset.tokenizerOverride = (value || undefined) as
                                                RegistryTokenizer | undefined
                                        }
                                    }
                                >
                                    <SelectOption value="">
                                        {language.tokenizerAuto}{editingPreset.profileSnapshot.recommendedTokenizer
                                            ? ` (${editingPreset.profileSnapshot.recommendedTokenizer})`
                                            : ''}
                                    </SelectOption>
                                    {#each tokenizerList as [value, label] (value)}
                                        <SelectOption {value}>{label}</SelectOption>
                                    {/each}
                                </Select>
                            {/snippet}
                        </SettingRow>
                        <SettingRow
                            title={language.additionalParams}
                            description={language.help.additionalParamsHelp}
                            stacked
                        >
                            {#snippet control()}
                                <Textarea
                                    bind:value={editingPreset.additionalParamsText}
                                    placeholder={'reasoning=json::{"effort":"max"}\nheader::X-Trace-Id=abc'}
                                    fullwidth
                                    autocomplete="off"
                                />
                            {/snippet}
                        </SettingRow>
                    </div>
                </SettingLayout>
            {:else if submenu === 3}
                <SettingLayout variant="section" title={language.modelPresetTestTitle} first>
                    <div class="flex flex-col gap-4 mb-6">
                        <p class="text-xs text-subtext">{language.help.modelPresetTestHelp}</p>
                        <Textarea
                            commitMode="input"
                            bind:value={testMessage}
                            placeholder={language.modelPresetTestDefault}
                            fullwidth
                            autocomplete="off"
                            height="24"
                        />
                        <Button
                            variant="default"
                            size="default"
                            className="self-start"
                            disabled={!!testing || testMessage.trim().length === 0}
                            onclick={runTest}
                        >
                            {testing ? language.modelPresetTestSending : language.modelPresetTestSend}
                        </Button>

                        {#if testResult}
                            <div
                                class="flex flex-col gap-1 rounded-md border p-3 text-sm {testResult.ok
                                    ? 'bg-success/20 border-success/40'
                                    : 'bg-danger/20 border-danger/40'}"
                            >
                                <span class="font-medium {testResult.ok ? 'text-success' : 'text-danger'}">
                                    {testResult.ok ? language.modelPresetTestSuccess : language.modelPresetTestFail}
                                    <span class="text-subtext font-normal ml-1">({testResult.latencyMs}ms)</span>
                                </span>
                                <span class="text-maintext whitespace-pre-wrap wrap-break-word">
                                    {testResult.message}
                                </span>
                            </div>
                        {/if}
                    </div>
                </SettingLayout>
            {/if}
        {/if}
    {:else}
        <SettingTabs
            tabs={[
                { label: language.modelPresetTabPresets, value: 0, description: language.help.modelPresetManagerDesc },
                { label: language.apiKeyManagerMenu, value: 1, description: language.help.apiKeyManagerDesc },
                { label: language.modelPresetTabOptions, value: 2 },
            ]}
            bind:selected={settingsMenu.modelPresetTab}
        />

        {#if settingsMenu.modelPresetTab === 1}
            <ApiKeyPoolManager />
        {:else if settingsMenu.modelPresetTab === 2}
            <ModelPresetOptions />
        {:else}
            {#if DBState.db.modelPresets.length === 0}
                <EmptyState title={language.modelPresetEmpty} description="" layout="section" />
            {:else}
                <SortableList
                    className="flex flex-col gap-3 mt-2"
                    dragPreviewText={id => DBState.db.modelPresets.find(preset => preset.id === id)?.name}
                    onReorder={orderedIds => {
                        const byId = new Map(DBState.db.modelPresets.map(preset => [preset.id, preset]))
                        DBState.db.modelPresets = orderedIds
                            .map(id => byId.get(id))
                            .filter(preset => preset !== undefined)
                    }}
                    onDragStart={() => {
                        suppressPresetClick = true
                    }}
                    onDragEnd={endPresetDrag}
                >
                    {#each DBState.db.modelPresets as preset, i (preset.id)}
                        <button
                            data-sortable-key={preset.id}
                            class="flex items-center text-maintext border border-darkborderc rounded-md p-3 risu-interactive-surface transition-colors text-left"
                            onclick={() => {
                                if (suppressPresetClick) return
                                editingId = preset.id
                                submenu = 0
                            }}
                        >
                            <div class="flex flex-col min-w-0 grow">
                                <span class="text-sm text-maintext truncate flex items-center gap-1.5">
                                    {#if getPresetUpdateStatus(preset) === 'updatable'}
                                        <Tooltip size="compact">
                                            {#snippet trigger(props)}
                                                <span {...props} class="w-2 h-2 rounded-full bg-highlight shrink-0"
                                                ></span>
                                            {/snippet}
                                            <span class="risu-plain-text">{language.profileUpdateAvailable}</span>
                                        </Tooltip>
                                    {/if}
                                    <span class="truncate">{preset.name}</span>
                                </span>
                                {#if preset.profileSnapshot?.profileId}
                                    <span class="text-xs text-subtext truncate">
                                        {preset.profileSnapshot.profileId}
                                    </span>
                                {/if}
                            </div>
                            <div class="no-sort flex gap-2 shrink-0 ml-2">
                                <div
                                    class="text-subtext risu-interactive-accent cursor-pointer"
                                    role="button"
                                    tabindex="0"
                                    onclick={e => {
                                        e.stopPropagation()
                                        duplicate(i)
                                    }}
                                    onkeydown={e => {
                                        if (e.key === 'Enter') {
                                            e.currentTarget.click()
                                        }
                                    }}
                                    aria-label="duplicate"
                                >
                                    <CopyIcon size={18} />
                                </div>
                                <div
                                    class="text-subtext risu-interactive-danger cursor-pointer"
                                    role="button"
                                    tabindex="0"
                                    onclick={e => {
                                        e.stopPropagation()
                                        remove(preset.id)
                                    }}
                                    onkeydown={e => {
                                        if (e.key === 'Enter') {
                                            e.currentTarget.click()
                                        }
                                    }}
                                    aria-label="delete"
                                >
                                    <TrashIcon size={18} />
                                </div>
                            </div>
                        </button>
                    {/each}
                </SortableList>
            {/if}

            <ActionBar mode="footer">
                <IconButtonGroup>
                    <IconButton
                        size="lg"
                        onclick={createNew}
                        title={language.modelPresetCreate}
                        aria-label={language.modelPresetCreate}
                    >
                        <PlusIcon />
                    </IconButton>
                    <IconButton
                        size="lg"
                        onclick={refreshAllPresetProfiles}
                        disabled={refreshingAllPresets}
                        title={language.modelPresetRefreshAll}
                        aria-label={language.modelPresetRefreshAll}
                    >
                        <RefreshCwIcon class={refreshingAllPresets ? 'animate-spin' : ''} />
                    </IconButton>
                </IconButtonGroup>
            </ActionBar>
        {/if}
    {/if}
</SettingPage>
