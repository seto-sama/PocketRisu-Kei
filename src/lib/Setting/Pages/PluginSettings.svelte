<script lang="ts">
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import {
        DownloadIcon,
        PlusIcon,
        TrashIcon,
        LinkIcon,
        PowerIcon,
        PowerOffIcon,
        ShieldIcon,
        SquarePenIcon,
        UploadIcon,
    } from '@lucide/svelte'
    import { language } from 'src/lang'
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'

    import { DBState, showPopupEditor } from 'src/ts/stores.svelte'
    import {
        checkPluginUpdate,
        createBlankPlugin,
        getBlankPluginSource,
        importPlugin,
        isSupportedPlugin,
        loadPlugins,
        updatePlugin,
        type RisuPlugin,
    } from 'src/ts/plugins/plugins.svelte'
    import { downloadFile, requestImmediateSave } from 'src/ts/globalApi.svelte'
    import { sanitizeFileName } from 'src/ts/download'
    import { resetPluginPermission } from 'src/ts/plugins/apiV3/v3.svelte'
    import Input from '../../UI/components/Input.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import NumberInput from '../../UI/components/NumberInput.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import Checkbox from '../../UI/components/Checkbox.svelte'
    import ChoiceGroup from '../../UI/components/ChoiceGroup.svelte'
    import Textarea from '../../UI/components/Textarea.svelte'
    import IconButton from '../../UI/components/IconButton.svelte'
    import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
    import Tooltip from '../../UI/components/Tooltip.svelte'
    import SortableList from '../../UI/components/SortableList.svelte'
    import { deletePluginWithUndo } from 'src/ts/settingsUndo'
    import { pluginDisabledForMemorySession } from 'src/ts/plugins/pluginMemorySafety.svelte'
    import { isEventFromInteractiveChild } from 'src/lib/utils'

    const showParams = $state<string[]>([])
    let pluginSearch = $state('')
    let {
        embedded = false,
    }: {
        embedded?: boolean
    } = $props()

    function pluginTitle(plugin: RisuPlugin) {
        return plugin.displayName ?? plugin.name
    }

    function pluginDescription(plugin: RisuPlugin) {
        const version = plugin.versionOfPlugin?.replace(/^v/i, '')
        return version ? `${plugin.name} v${version}` : plugin.name
    }

    function pluginKey(plugin: RisuPlugin, index: number) {
        return plugin.name || `${index}`
    }

    function hasVisibleParams(plugin: RisuPlugin) {
        return Object.keys(plugin.arguments).some(arg => !arg.startsWith('hidden_'))
    }

    // Plugin-authored "label|value" lists; ChoiceGroup keys items by value, so drop repeats.
    function radioOptions(radio: string) {
        const seen = new Set<string>()
        return radio.split(',').flatMap(option => {
            const parts = option.split('|')
            const value = parts.at(-1) ?? ''
            if (seen.has(value)) return []
            seen.add(value)
            return [{ label: parts[0] ?? value, value }]
        })
    }

    function toggleParams(plugin: RisuPlugin, index: number) {
        const key = pluginKey(plugin, index)
        if (showParams.includes(key)) showParams.splice(showParams.indexOf(key), 1)
        else showParams.push(key)
    }

    function filteredPlugins(plugins: RisuPlugin[] = [], search: string) {
        const normalized = search.trim().toLowerCase()
        return plugins
            .map((plugin, index) => ({ plugin, index }))
            .filter(({ plugin }) => {
                if (!normalized) return true
                return (
                    pluginTitle(plugin).toLowerCase().includes(normalized) ||
                    plugin.name.toLowerCase().includes(normalized)
                )
            })
    }

    const visiblePlugins = $derived(filteredPlugins(DBState.db.plugins, pluginSearch))

    function reorderPlugins(orderedKeys: string[]) {
        const plugins = DBState.db.plugins ?? []
        const visibleByKey = new Map(visiblePlugins.map(({ plugin, index }) => [pluginKey(plugin, index), plugin]))
        const reorderedVisible = orderedKeys
            .map(key => visibleByKey.get(key))
            .filter((plugin): plugin is RisuPlugin => !!plugin)
        if (reorderedVisible.length !== orderedKeys.length) return

        const visibleKeys = new Set(orderedKeys)
        let visibleIndex = 0
        DBState.db.plugins = plugins.map((plugin, index) =>
            visibleKeys.has(pluginKey(plugin, index)) ? (reorderedVisible[visibleIndex++] ?? plugin) : plugin,
        )
        void loadPlugins()
        void requestImmediateSave()
    }

    function openPluginScriptEditor(plugin: RisuPlugin) {
        const originalScript = plugin.script ?? ''
        showPopupEditor({
            value: originalScript,
            title: pluginTitle(plugin),
            mode: 'plain',
            commitMode: 'submit',
            onCommit: async nextScript => {
                if (nextScript === originalScript) return true
                const updated = await importPlugin(nextScript, {
                    isUpdate: true,
                    originalPluginName: plugin.name,
                })
                if (updated) notifySuccess(language.pluginUpdated)
                return updated
            },
        })
    }

    function openNewPluginEditor() {
        showPopupEditor({
            value: getBlankPluginSource(),
            title: language.createPlugin,
            mode: 'plain',
            commitMode: 'submit',
            onCommit: async script => {
                const created = await createBlankPlugin(script)
                if (created) notifySuccess(language.pluginCreated)
                return created
            },
        })
    }
</script>

{#snippet content()}
    <SettingLayout variant="search" className="mb-4">
        <Input className="min-w-0 grow" placeholder={language.search} bind:value={pluginSearch} />
        {#snippet control()}
            <IconButtonGroup size="lg">
                <IconButton
                    title={language.createPlugin}
                    aria-label={language.createPlugin}
                    onclick={openNewPluginEditor}
                >
                    <PlusIcon />
                </IconButton>

                <IconButton
                    title={language.importPlugin}
                    aria-label={language.importPlugin}
                    onclick={() => void importPlugin()}
                    data-file-picker
                >
                    <UploadIcon />
                </IconButton>
            </IconButtonGroup>
        {/snippet}
    </SettingLayout>

    <SortableList className="w-full max-w-full flex flex-col gap-3 flex-1 overflow-y-auto" onReorder={reorderPlugins}>
        {#if pluginSearch.trim() && visiblePlugins.length === 0}
            <EmptyState layout="section" />
        {:else if !DBState.db.plugins || DBState.db.plugins?.length === 0}
            <EmptyState title={language.noPlugins} description="" layout="section" />
        {/if}
        {#each visiblePlugins as { plugin, index } (plugin.name)}
            {const pluginUnsupported = $derived(!isSupportedPlugin(plugin))}
            {const memoryPowerLocked = $derived(pluginDisabledForMemorySession(plugin))}
            {const pluginPowerLocked = $derived(memoryPowerLocked || pluginUnsupported)}
            {const pluginPoweredOn = $derived(!!plugin.enabled && !pluginPowerLocked)}
            {const pluginPowerLabel = $derived(
                pluginUnsupported
                    ? language.pluginApiUnsupported
                    : memoryPowerLocked
                      ? language.pluginMemoryDisabledForSession
                      : pluginPoweredOn
                        ? language.disablePlugin
                        : language.enablePlugin,
            )}
            <div
                data-sortable-key={pluginKey(plugin, index)}
                class="flex items-center text-maintext border border-darkborderc rounded-md p-3 risu-interactive-surface transition-colors text-left cursor-grab active:cursor-grabbing"
                role="button"
                tabindex="0"
                aria-expanded={plugin.version !== 1 && hasVisibleParams(plugin)
                    ? showParams.includes(pluginKey(plugin, index))
                    : undefined}
                onclick={() => toggleParams(plugin, index)}
                onkeydown={event => {
                    if (isEventFromInteractiveChild(event) || (event.key !== 'Enter' && event.key !== ' ')) return
                    event.preventDefault()
                    toggleParams(plugin, index)
                }}
            >
                <div class="flex flex-col min-w-0 grow">
                    <span class="text-sm text-maintext truncate flex items-center gap-1.5">
                        <span class="truncate">{pluginTitle(plugin)}</span>
                    </span>
                    <span class="text-xs text-subtext truncate">{pluginDescription(plugin)}</span>
                </div>
                <IconButtonGroup size="default" className="no-sort shrink-0 ml-2">
                    {#if plugin.customLink}
                        {#each plugin.customLink as link}
                            {#if typeof link.link === 'string' && (link.link.startsWith('http://') || link.link.startsWith('https://'))}
                                <Tooltip size="compact">
                                    {#snippet trigger(props)}
                                        <a
                                            {...props}
                                            href={link.link}
                                            target="_blank"
                                            rel="nofollow noopener noreferrer"
                                            class="inline-flex size-6 shrink-0 items-center justify-center text-subtext risu-interactive-accent"
                                            aria-label={link.hoverText ?? link.link}
                                            onclick={e => {
                                                e.stopPropagation()
                                            }}
                                        >
                                            <LinkIcon></LinkIcon>
                                        </a>
                                    {/snippet}
                                    <span class="risu-plain-text">{link.hoverText ?? link.link}</span>
                                </Tooltip>
                            {/if}
                        {/each}
                    {/if}

                    {#if plugin.updateURL}
                        {#await checkPluginUpdate(plugin) then updateInfo}
                            {#if updateInfo}
                                <IconButton
                                    title={language.updatePlugin}
                                    aria-label={language.updatePlugin}
                                    className="text-success"
                                    onclick={async e => {
                                        e.stopPropagation()
                                        const v = await alertConfirm(language.pluginUpdateFoundInstallIt)
                                        if (v) {
                                            updatePlugin(plugin)
                                        }
                                    }}
                                >
                                    <PlusIcon />
                                </IconButton>
                            {/if}
                        {/await}
                    {/if}

                    <Tooltip disabled={!pluginPowerLocked}>
                        {#snippet trigger(props)}
                            <span {...props} class="inline-flex">
                                <IconButton
                                    title={pluginPowerLabel}
                                    aria-label={pluginPowerLabel}
                                    active={pluginPoweredOn}
                                    activeColor="primary"
                                    disabled={pluginPowerLocked}
                                    onclick={e => {
                                        e.stopPropagation()
                                        if (pluginPowerLocked) return
                                        plugin.enabled = !plugin.enabled
                                        DBState.db.plugins[index] = plugin
                                        void loadPlugins()
                                        void requestImmediateSave()
                                    }}
                                >
                                    {#if pluginPoweredOn}
                                        <PowerIcon />
                                    {:else}
                                        <PowerOffIcon />
                                    {/if}
                                </IconButton>
                            </span>
                        {/snippet}
                        {pluginPowerLabel}
                    </Tooltip>

                    <IconButton
                        title={language.resetPluginPermission}
                        aria-label={language.resetPluginPermission}
                        onclick={async e => {
                            e.stopPropagation()
                            const v = await alertConfirm(
                                language.resetPluginPermissionConfirm.replace('{}', plugin.displayName ?? plugin.name),
                            )
                            if (v) {
                                await resetPluginPermission(plugin.name)
                                notifySuccess(
                                    language.resetPluginPermissionDone.replace('{}', plugin.displayName ?? plugin.name),
                                )
                            }
                        }}
                    >
                        <ShieldIcon />
                    </IconButton>

                    <IconButton
                        title={language.editPlugin}
                        aria-label={language.editPlugin}
                        onclick={e => {
                            e.stopPropagation()
                            openPluginScriptEditor(plugin)
                        }}
                    >
                        <SquarePenIcon />
                    </IconButton>

                    <IconButton
                        title={language.exportPlugin}
                        aria-label={language.exportPlugin}
                        onclick={async e => {
                            e.stopPropagation()
                            await downloadFile(sanitizeFileName(plugin.name, 'plugin', '.js'), plugin.script)
                        }}
                    >
                        <DownloadIcon />
                    </IconButton>

                    <IconButton
                        title={language.deletePlugin}
                        aria-label={language.deletePlugin}
                        tone="destructive"
                        onclick={async e => {
                            e.stopPropagation()
                            const v = await alertConfirm(language.deleteConfirm(plugin.displayName ?? plugin.name))
                            if (v) {
                                try {
                                    await deletePluginWithUndo(plugin.name)
                                } catch (error) {
                                    notifyError(error)
                                }
                            }
                        }}
                    >
                        <TrashIcon />
                    </IconButton>
                </IconButtonGroup>
            </div>
            {#if plugin.version === 1}
                <span class="text-danger text-xs">
                    {language.pluginVersionWarn
                        .replace('{{plugin_version}}', 'API V1')
                        .replace('{{required_version}}', 'API V3')}
                </span>
            {:else if hasVisibleParams(plugin) && showParams.includes(pluginKey(plugin, index))}
                <div class="flex flex-col bg-dark-900/50 p-3 rounded-md border border-darkborderc">
                    {#each Object.keys(plugin.arguments) as arg (arg)}
                        {#if !arg.startsWith('hidden_')}
                            {#if typeof plugin?.argMeta?.[arg]?.divider === 'string'}
                                {#if plugin?.argMeta?.[arg]?.divider}
                                    <div class="flex items-center mt-6">
                                        <div aria-hidden="true" class="w-full border-t border-darkborderc"></div>
                                        <div class="relative flex justify-center">
                                            <span class="px-2 text-sm text-textarea text-nowrap">
                                                {plugin?.argMeta?.[arg]?.divider}
                                            </span>
                                        </div>
                                        <div aria-hidden="true" class="w-full border-t border-darkborderc"></div>
                                    </div>
                                {:else}
                                    <div aria-hidden="true" class="w-full border-t border-darkborderc mt-6"></div>
                                {/if}
                            {/if}
                            <span class="mb-2 mt-6">{plugin?.argMeta?.[arg]?.name || arg}</span>
                            {#if plugin?.argMeta?.[arg]?.description}
                                <span class="mb-2 text-xs text-subtext">{plugin?.argMeta?.[arg]?.description}</span>
                            {/if}
                            {#if Array.isArray(plugin.arguments[arg])}
                                <Select
                                    className="mt-2 mb-4"
                                    bind:value={DBState.db.plugins[index].realArg[arg] as string}
                                >
                                    {#each plugin.arguments[arg] as a}
                                        <SelectOption value={a}>{a}</SelectOption>
                                    {/each}
                                </Select>
                            {:else if plugin.arguments[arg] === 'string'}
                                {#if plugin?.argMeta?.[arg]?.textarea}
                                    <Textarea
                                        commitMode="debounce"
                                        className="mt-2"
                                        popupTitle={`${pluginTitle(plugin)} · ${plugin?.argMeta?.[arg]?.name || arg}`}
                                        bind:value={DBState.db.plugins[index].realArg[arg] as string}
                                        placeholder={plugin?.argMeta?.[arg]?.placeholder}
                                    />
                                {:else if plugin?.argMeta?.[arg]?.radio}
                                    <ChoiceGroup
                                        className="mt-2"
                                        value={String(DBState.db.plugins[index].realArg[arg] ?? '')}
                                        options={radioOptions(plugin.argMeta[arg].radio)}
                                        onValueChange={value => {
                                            DBState.db.plugins[index].realArg[arg] = value
                                        }}
                                    />
                                {:else}
                                    <Input
                                        commitMode="blur"
                                        className="mt-2"
                                        bind:value={DBState.db.plugins[index].realArg[arg] as string}
                                        placeholder={plugin?.argMeta?.[arg]?.placeholder}
                                    />
                                {/if}
                            {:else if plugin.arguments[arg] === 'int'}
                                {#if plugin?.argMeta?.[arg]?.checkbox}
                                    <Checkbox
                                        check={DBState.db.plugins[index].realArg[arg] === '1'}
                                        onChange={e => {
                                            DBState.db.plugins[index].realArg[arg] = e ? '1' : '0'
                                        }}
                                        margin={false}
                                        name={plugin?.argMeta?.[arg]?.checkbox === '1'
                                            ? language.enable
                                            : plugin?.argMeta?.[arg]?.checkbox}
                                    />
                                {:else if plugin?.argMeta?.[arg]?.radio}
                                    <ChoiceGroup
                                        className="mt-2"
                                        value={String(DBState.db.plugins[index].realArg[arg] ?? '')}
                                        options={radioOptions(plugin.argMeta[arg].radio)}
                                        onValueChange={value => {
                                            DBState.db.plugins[index].realArg[arg] = parseInt(value)
                                        }}
                                    />
                                {:else}
                                    <NumberInput
                                        className="mt-2"
                                        bind:value={DBState.db.plugins[index].realArg[arg] as number}
                                        placeholder={plugin?.argMeta?.[arg]?.placeholder}
                                    />
                                {/if}
                            {/if}
                        {/if}
                    {/each}
                </div>
            {/if}
        {/each}
    </SortableList>

    <span class="block text-danger text-xs mt-4">{language.pluginWarn}</span>
{/snippet}

{#if embedded}
    {@render content()}
{:else}
    <SettingPage title={language.plugin}>
        {@render content()}
    </SettingPage>
{/if}
