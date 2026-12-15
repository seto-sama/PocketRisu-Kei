<script lang="ts">
    import { language } from 'src/lang'
    import Help from 'src/lib/Others/Help.svelte'
    import PresetPickerActions from 'src/lib/UI/PresetPickerActions.svelte'
    import PresetPickerLayout from 'src/lib/UI/PresetPickerLayout.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import ApiKeyModeControl, {
        getInitialApiKeyInputMode,
        type ApiKeyInputMode,
    } from 'src/lib/Setting/ApiKeyModeControl.svelte'
    import PresetHeader from '../../UI/components/PresetHeader.svelte'
    import Slider from '../../UI/components/Slider.svelte'
    import Switch from '../../UI/components/Switch.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import Textarea from '../../UI/components/Textarea.svelte'
    import Input from '../../UI/components/Input.svelte'
    import InlineEditableName from '../../UI/components/InlineEditableName.svelte'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import { exportPreset, importPresets } from 'src/ts/preset/transfer'
    import { listApiKeys } from 'src/ts/preset/apiKeyPool'
    import { createHypaV3Preset } from 'src/ts/process/memory/hypav3Preset'
    import {
        HYPA_CHAT_COUNT_MAX,
        HYPA_CHAT_COUNT_MIN,
        HYPA_CONCURRENT_REQUEST_MAX,
        HYPA_CONCURRENT_REQUEST_MIN,
    } from 'src/ts/process/memory/hypav3'
    import { DBState } from 'src/ts/stores.svelte'
    import { removeTagFromItems, toggleItemTag } from 'src/ts/preset/tags'
    import {
        appendPresetItem,
        clonePresetWithNewId,
        duplicatePresetItem,
        movePresetItem,
        removePresetItem,
    } from 'src/ts/preset/collection'
    import { withPresetUndo } from 'src/ts/preset/undo'

    let { maxMemoryRatio }: { maxMemoryRatio: Promise<number> } = $props()

    let pickerOpen = $state(false)
    let selectedFolder = $state('all')
    let searchQuery = $state('')
    let visibleItemIndexes = $state<number[]>([])
    let emptyMessage = $state('')
    const initialOpenAIKeyRef = listApiKeys('openai').find(entry => entry.key === DBState.db.supaMemoryKey)?.id ?? ''
    const initialVoyageKeyRef = listApiKeys('voyage').find(entry => entry.key === DBState.db.voyageApiKey)?.id ?? ''
    const initialCustomKeyRef = listApiKeys().find(entry => entry.key === DBState.db.hypaCustomSettings.key)?.id ?? ''
    let openAIKeyRef = $state(initialOpenAIKeyRef)
    let voyageKeyRef = $state(initialVoyageKeyRef)
    let customKeyRef = $state(initialCustomKeyRef)
    let openAIKeyMode = $state<ApiKeyInputMode>(
        getInitialApiKeyInputMode(initialOpenAIKeyRef, DBState.db.supaMemoryKey),
    )
    let voyageKeyMode = $state<ApiKeyInputMode>(getInitialApiKeyInputMode(initialVoyageKeyRef, DBState.db.voyageApiKey))
    let customKeyMode = $state<ApiKeyInputMode>(
        getInitialApiKeyInputMode(initialCustomKeyRef, DBState.db.hypaCustomSettings.key),
    )

    const tags = $derived(DBState.db.hypaV3PresetTags ?? [])
    const preset = $derived(DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId])
    const settings = $derived(preset?.settings)
    const openAIKeys = $derived(listApiKeys('openai'))
    const voyageKeys = $derived(listApiKeys('voyage'))
    const allKeys = $derived(listApiKeys())
    const embeddingProvider = $derived.by(() => {
        if (['openai3small', 'openai3large', 'ada'].includes(DBState.db.hypaModel)) return 'openai'
        if (['voyage4large', 'voyageContext3', 'voyageContext4'].includes(DBState.db.hypaModel)) return 'voyage'
        if (DBState.db.hypaModel === 'custom') return 'custom'
        return 'openai'
    })

    function selectEmbeddingProvider(provider: string) {
        if (provider === 'openai') DBState.db.hypaModel = 'openai3small'
        else if (provider === 'voyage') DBState.db.hypaModel = 'voyage4large'
        else if (provider === 'custom') DBState.db.hypaModel = 'custom'
        else DBState.db.hypaModel = 'openai3small'
    }

    $effect(() => {
        for (const [ref, target] of [
            [openAIKeyRef, 'openai'],
            [voyageKeyRef, 'voyage'],
            [customKeyRef, 'custom'],
        ] as const) {
            if (!ref) continue
            const entry = allKeys.find(key => key.id === ref)
            if (!entry) {
                if (target === 'openai') {
                    openAIKeyRef = ''
                    openAIKeyMode = 'direct'
                } else if (target === 'voyage') {
                    voyageKeyRef = ''
                    voyageKeyMode = 'direct'
                } else {
                    customKeyRef = ''
                    customKeyMode = 'direct'
                }
                continue
            }
            if (target === 'openai') DBState.db.supaMemoryKey = entry.key
            else if (target === 'voyage') DBState.db.voyageApiKey = entry.key
            else DBState.db.hypaCustomSettings.key = entry.key
        }
    })

    function movePreset(fromIndex: number, toIndex: number) {
        const result = movePresetItem(DBState.db.hypaV3Presets, DBState.db.hypaV3PresetId, fromIndex, toIndex)
        if (!result.changed) return
        DBState.db.hypaV3Presets = result.items
        DBState.db.hypaV3PresetId = result.selectedIndex
    }

    function selectPreset(index: number) {
        DBState.db.hypaV3PresetId = index
        pickerOpen = false
    }

    function addPreset() {
        const next = createHypaV3Preset()
        next.tagIds = undefined
        const result = appendPresetItem(DBState.db.hypaV3Presets, next)
        DBState.db.hypaV3Presets = result.items
        selectPreset(result.selectedIndex)
    }

    function duplicatePreset(index: number) {
        const result = duplicatePresetItem(DBState.db.hypaV3Presets, index, source => {
            const next = clonePresetWithNewId(source)
            next.name = `${next.name} ${language.copy}`
            return next
        })
        if (!result.changed) return
        DBState.db.hypaV3Presets = result.items
        DBState.db.hypaV3PresetId = result.selectedIndex
        notifySuccess(language.presetDuplicated)
    }

    async function removePreset(index: number) {
        if (DBState.db.hypaV3Presets.length <= 1) return notifyError(language.hypaV3Settings.presetRequiredError)
        const target = DBState.db.hypaV3Presets[index]
        if (!(await alertConfirm(language.deleteConfirm(target.name)))) return
        const result = removePresetItem(DBState.db.hypaV3Presets, DBState.db.hypaV3PresetId, index)
        if (!result.changed) return
        withPresetUndo(['hypaV3Presets'], () => {
            DBState.db.hypaV3Presets = result.items
            DBState.db.hypaV3PresetId = result.selectedIndex
        })
    }

    function useKey(id: string, target: 'openai' | 'custom' | 'voyage') {
        if (target === 'openai') openAIKeyRef = id
        else if (target === 'voyage') voyageKeyRef = id
        else customKeyRef = id
        if (!id) return
        const key = allKeys.find(entry => entry.id === id)?.key
        if (!key) return
        if (target === 'openai') DBState.db.supaMemoryKey = key
        else if (target === 'voyage') DBState.db.voyageApiKey = key
        else DBState.db.hypaCustomSettings.key = key
    }
</script>

<div class="flex flex-col w-full">
    <SettingLayout variant="section" title={language.HypaMemory} first>
        <div class="[&>*:first-child]:border-t-0">
            <SettingLayout
                variant="row"
                title={`${language.HypaMemory} V3`}
                description={language.help.hypaV3Description}
            >
                {#snippet control()}<Switch
                        bind:checked={DBState.db.hypaV3}
                        onCheckedChange={on => (DBState.db.memoryAlgorithmType = on ? 'hypaMemoryV3' : 'none')}
                    />{/snippet}
            </SettingLayout>

            {#if DBState.db.hypaV3}
                {#if settings}
                    <SettingLayout
                        variant="row"
                        title={language.hypaV3Settings.alwaysToggleOnLabel}
                        description={language.help.hypaV3AlwaysToggleOn}
                    >
                        {#snippet control()}<Switch bind:checked={settings.alwaysToggleOn} />{/snippet}
                    </SettingLayout>
                {/if}

                <SettingLayout variant="row" title={language.presets} description={language.help.hypaV3Preset}>
                    {#snippet control()}
                        <PresetHeader
                            compact
                            label={language.presets}
                            activeName={preset?.name ?? 'Default'}
                            onManage={() => (pickerOpen = true)}
                        />
                    {/snippet}
                </SettingLayout>

                {#if settings}
                    <SettingLayout
                        variant="row"
                        title={language.summarizationPrompt}
                        description={language.help.summarizationPrompt}
                        stacked
                    >
                        <Textarea
                            commitMode="debounce"
                            bind:value={settings.summarizationPrompt}
                            placeholder={language.hypaV3Settings.promptPlaceholder}
                        />
                    </SettingLayout>
                    <SettingLayout
                        variant="row"
                        title={language.reSummarizationPrompt}
                        description={language.help.reSummarizationPrompt}
                        stacked
                    >
                        <Textarea
                            commitMode="debounce"
                            bind:value={settings.reSummarizationPrompt}
                            placeholder={language.hypaV3Settings.promptPlaceholder}
                        />
                    </SettingLayout>

                    <h3 class="text-base font-bold mt-8 mb-1">{language.hypaV3Settings.memoryConfigurationLabel}</h3>
                    <div class="[&>*:first-child]:border-t-0">
                        <SettingLayout variant="row" title={language.hypaV3Settings.maxMemoryTokensRatioLabel}>
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    {#await maxMemoryRatio then ratio}<Slider
                                            min={0}
                                            max={1}
                                            step={0.01}
                                            fixed={2}
                                            disabled
                                            value={ratio}
                                        />{:catch}<span class="text-sm text-danger">
                                            {language.hypaV3Settings.maxMemoryTokensRatioError}
                                        </span>{/await}
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.memoryTokensRatioLabel}
                            description={language.help.hypaV3MemoryTokensRatio}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={0}
                                        max={1}
                                        step={0.01}
                                        fixed={2}
                                        bind:value={settings.memoryTokensRatio}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.extraSummarizationRatioLabel}
                            description={language.help.hypaV3ExtraSummarizationRatio}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={0}
                                        max={1 - settings.memoryTokensRatio}
                                        step={0.01}
                                        fixed={2}
                                        bind:value={settings.extraSummarizationRatio}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.recentMemoryRatioLabel}
                            description={language.help.hypaV3RecentMemoryRatio}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={0}
                                        max={1}
                                        step={0.01}
                                        fixed={2}
                                        bind:value={settings.recentMemoryRatio}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.similarMemoryRatioLabel}
                            description={language.help.hypaV3SimilarMemoryRatio}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={0}
                                        max={1 - settings.recentMemoryRatio}
                                        step={0.01}
                                        fixed={2}
                                        bind:value={settings.similarMemoryRatio}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.randomMemoryRatioLabel}
                            description={language.help.hypaV3RandomMemoryRatio}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={0}
                                        max={1}
                                        step={0.01}
                                        fixed={2}
                                        disabled
                                        value={Math.max(
                                            0,
                                            1 - settings.recentMemoryRatio - settings.similarMemoryRatio,
                                        )}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.preserveOrphanedMemoryLabel}
                            description={language.help.hypaV3PreserveOrphanedMemory}
                        >
                            {#snippet control()}<Switch bind:checked={settings.preserveOrphanedMemory} />{/snippet}
                        </SettingLayout>
                    </div>

                    <h3 class="text-base font-bold mt-8 mb-1">{language.hypaV3Settings.summaryCreationLabel}</h3>
                    <div class="[&>*:first-child]:border-t-0">
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.summarizationMaxConcurrentLabel}
                            description={language.help.hypaV3SummarizationMaxConcurrent}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={HYPA_CONCURRENT_REQUEST_MIN}
                                        max={HYPA_CONCURRENT_REQUEST_MAX}
                                        step={1}
                                        bind:value={settings.summarizationMaxConcurrent}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.maxChatsPerSummaryLabel}
                            description={language.help.hypaV3MaxChatsPerSummary}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={HYPA_CHAT_COUNT_MIN}
                                        max={HYPA_CHAT_COUNT_MAX}
                                        step={1}
                                        bind:value={settings.maxChatsPerSummary}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.doNotSummarizeUserMessageLabel}
                            description={language.help.hypaV3DoNotSummarizeUserMessage}
                        >
                            {#snippet control()}<Switch bind:checked={settings.doNotSummarizeUserMessage} />{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.applyRegexScriptWhenRerollingLabel}
                            description={language.help.hypaV3ProcessRegexScript}
                        >
                            {#snippet control()}<Switch bind:checked={settings.processRegexScript} />{/snippet}
                        </SettingLayout>
                    </div>

                    <h3 class="text-base font-bold mt-8 mb-1">{language.hypaV3Settings.similaritySearchLabel}</h3>
                    <div class="[&>*:first-child]:border-t-0">
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.embeddingMaxConcurrentLabel}
                            description={language.help.hypaV3EmbeddingMaxConcurrent}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={HYPA_CONCURRENT_REQUEST_MIN}
                                        max={HYPA_CONCURRENT_REQUEST_MAX}
                                        step={1}
                                        bind:value={settings.embeddingMaxConcurrent}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.queryChatCountLabel}
                            description={language.help.hypaV3QueryChatCount}
                        >
                            {#snippet control()}<div class="w-(--risu-control-width)">
                                    <Slider
                                        min={HYPA_CHAT_COUNT_MIN}
                                        max={HYPA_CHAT_COUNT_MAX}
                                        step={1}
                                        bind:value={settings.queryChatCount}
                                    />
                                </div>{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.summaryChunkSeparatorLabel}
                            description={language.help.hypaV3SummaryChunkSeparator}
                        >
                            {#snippet control()}<Input
                                    commitMode="blur"
                                    className="w-(--risu-control-width) text-sm"
                                    size="sm"
                                    bind:value={settings.summaryChunkSeparator}
                                />{/snippet}
                        </SettingLayout>
                        <SettingLayout
                            variant="row"
                            title={language.hypaV3Settings.useExperimentalImplLabel}
                            description={language.help.hypaV3UseExperimentalImpl}
                        >
                            {#snippet control()}<Switch bind:checked={settings.useExperimentalImpl} />{/snippet}
                        </SettingLayout>
                        {#if !settings.useExperimentalImpl}
                            <SettingLayout
                                variant="row"
                                title={language.hypaV3Settings.enableSimilarityCorrectionLabel}
                                description={language.help.hypaV3EnableSimilarityCorrection}
                            >
                                {#snippet control()}<Switch
                                        bind:checked={settings.enableSimilarityCorrection}
                                    />{/snippet}
                            </SettingLayout>
                        {/if}
                    </div>
                {/if}
            {/if}
        </div>
    </SettingLayout>

    <SettingLayout variant="section" title={language.embedding}>
        <div class="[&>*:first-child]:border-t-0">
            <SettingLayout
                variant="row"
                title={language.hypaV3Settings.embeddingProviderLabel}
                description={language.help.embedding}
            >
                {#snippet control()}<Select
                        className="w-(--risu-control-width) text-sm"
                        size="sm"
                        value={embeddingProvider}
                        onchange={e => selectEmbeddingProvider(e.currentTarget.value)}
                    >
                        <SelectOption value="openai">OpenAI</SelectOption>
                        <SelectOption value="voyage">Voyage</SelectOption>
                        <SelectOption value="custom">Custom (OpenAI-Compatible)</SelectOption>
                    </Select>{/snippet}
            </SettingLayout>
            {#if embeddingProvider !== 'custom'}<SettingLayout
                    variant="row"
                    title={language.hypaV3Settings.embeddingModelLabel}
                    description={language.help.hypaV3EmbeddingModel}
                >
                    {#snippet control()}<Select
                            className="w-(--risu-control-width) text-sm"
                            size="sm"
                            bind:value={DBState.db.hypaModel}
                        >
                            {#if embeddingProvider === 'openai'}
                                <SelectOption value="openai3small">text-embedding-3-small</SelectOption>
                                <SelectOption value="openai3large">text-embedding-3-large</SelectOption>
                                <SelectOption value="ada">Ada (text-embedding-ada-002)</SelectOption>
                            {:else if embeddingProvider === 'voyage'}
                                <SelectOption value="voyage4large">voyage-4-large</SelectOption>
                                <SelectOption value="voyageContext3">voyage-context-3</SelectOption>
                                <SelectOption value="voyageContext4">voyage-context-4</SelectOption>
                            {/if}
                        </Select>{/snippet}
                </SettingLayout>{/if}
            {#if embeddingProvider === 'openai'}
                <SettingLayout
                    variant="row"
                    title={language.hypaV3Settings.openAIAPIKeyLabel}
                    description={language.help.embeddingApiKey}
                >
                    {#snippet control()}<ApiKeyModeControl
                            bind:mode={openAIKeyMode}
                            entries={openAIKeys}
                            selectedId={openAIKeyRef}
                            bind:directValue={DBState.db.supaMemoryKey}
                            onSelect={id => useKey(id, 'openai')}
                        />{/snippet}
                </SettingLayout>
            {:else if embeddingProvider === 'voyage'}
                <SettingLayout
                    variant="row"
                    title={language.hypaV3Settings.voyageAPIKeyLabel}
                    description={language.help.embeddingApiKey}
                >
                    {#snippet control()}<ApiKeyModeControl
                            bind:mode={voyageKeyMode}
                            entries={voyageKeys}
                            selectedId={voyageKeyRef}
                            bind:directValue={DBState.db.voyageApiKey}
                            onSelect={id => useKey(id, 'voyage')}
                        />{/snippet}
                </SettingLayout>
            {:else if embeddingProvider === 'custom'}
                <SettingLayout
                    variant="row"
                    title={language.hypaV3Settings.urlLabel}
                    description={language.help.embeddingCustomURL}
                >
                    {#snippet control()}<Input
                            commitMode="blur"
                            className="w-(--risu-control-width) text-sm"
                            size="sm"
                            bind:value={DBState.db.hypaCustomSettings.url}
                        />{/snippet}
                </SettingLayout>
                <SettingLayout
                    variant="row"
                    title={language.hypaV3Settings.embeddingModelLabel}
                    description={language.help.hypaV3EmbeddingModel}
                >
                    {#snippet control()}<Input
                            commitMode="blur"
                            className="w-(--risu-control-width) text-sm"
                            size="sm"
                            bind:value={DBState.db.hypaCustomSettings.model}
                        />{/snippet}
                </SettingLayout>
                <SettingLayout variant="row" title={language.apiKey} description={language.help.embeddingApiKey}>
                    {#snippet control()}<ApiKeyModeControl
                            bind:mode={customKeyMode}
                            entries={allKeys}
                            selectedId={customKeyRef}
                            bind:directValue={DBState.db.hypaCustomSettings.key}
                            onSelect={id => useKey(id, 'custom')}
                            showProvider
                        />{/snippet}
                </SettingLayout>
            {/if}
        </div>
    </SettingLayout>
</div>

{#if pickerOpen}
    <PresetPickerLayout
        title={`${language.HypaMemory} ${language.presets}`}
        folders={tags}
        itemFolderIds={DBState.db.hypaV3Presets.map(item => item.tagIds)}
        organizationKind="tag"
        organizationUndoKeys={['hypaV3Presets', 'hypaV3PresetTags']}
        itemNames={DBState.db.hypaV3Presets.map(item => item.name)}
        itemDragDataKey="hypaPresetIndex"
        bind:selectedFolder
        bind:searchQuery
        bind:visibleItemIndexes
        bind:emptyMessage
        bind:open={pickerOpen}
        onFoldersChange={next => (DBState.db.hypaV3PresetTags = next)}
        onAssignItem={(index, tagId) =>
            (DBState.db.hypaV3Presets = toggleItemTag(DBState.db.hypaV3Presets, index, tagId))}
        onDeleteFolder={tagId => (DBState.db.hypaV3Presets = removeTagFromItems(DBState.db.hypaV3Presets, tagId))}
        selectedItemIndex={DBState.db.hypaV3PresetId}
        onMoveItem={movePreset}
        onSelectItem={selectPreset}
        onDuplicateItem={duplicatePreset}
        onExportItem={index => exportPreset('hypaV3', index)}
        onDeleteItem={removePreset}
        itemRenameable
    >
        {#snippet itemContent(index, renameController)}
            <InlineEditableName
                controller={renameController}
                bind:value={DBState.db.hypaV3Presets[index].name}
                size="default"
                editorLeadingInset="row"
                placeholder="string"
                onActivate={() => selectPreset(index)}
            />
        {/snippet}
        <PresetPickerActions onCreate={addPreset} onImport={() => importPresets('hypaV3')} />
    </PresetPickerLayout>
{/if}
