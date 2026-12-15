<script lang="ts">
    import { formatBytes } from 'src/ts/util/bytes'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Input from '../../UI/components/Input.svelte'
    import Select from '../../UI/components/Select.svelte'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import { RefreshCwIcon, Trash2Icon } from '@lucide/svelte'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import { getDatabase } from 'src/ts/storage/database.svelte'
    import {
        ensurePluginStorageMigration,
        SafeLocalStorage,
        SafeLocalPluginStorage,
    } from 'src/ts/plugins/pluginSafeClass'
    import { getOwners, removeOwner, type PluginStorageBackend } from 'src/ts/plugins/pluginStorageMeta'
    import { language } from 'src/lang'
    import { showPopupEditor } from 'src/ts/stores.svelte'
    import { describePluginStorageValue, type PluginStorageDisplay } from './pluginStorageDisplay'

    const UNKNOWN = '__risu_unknown__'
    const LIST_LIMIT = 100
    const DELETE_PREVIEW_LIMIT = 160

    interface Entry extends PluginStorageDisplay {
        key: string
        owner?: string
    }

    const BACKENDS: { id: PluginStorageBackend; label: () => string; desc: () => string }[] = [
        {
            id: 'includedInSave',
            label: () => language.pluginStorageBackendSave,
            desc: () => language.help.pluginStorageBackendSaveDesc,
        },
        {
            id: 'localStorage',
            label: () => language.pluginStorageBackendLocal,
            desc: () => language.help.pluginStorageBackendLocalDesc,
        },
        {
            id: 'localForage',
            label: () => language.pluginStorageBackendIdb,
            desc: () => language.help.pluginStorageBackendIdbDesc,
        },
    ]

    const safeLocal = new SafeLocalStorage()
    const localForage = new SafeLocalPluginStorage()

    let backend = $state<PluginStorageBackend>('includedInSave')
    const backendInfo = $derived(BACKENDS.find(item => item.id === backend)!)
    let entries = $state<Entry[]>([])
    let loading = $state(false)
    let loadError = $state<string | null>(null)
    let loadProgress = $state(0)
    let loadTotal = $state(0)
    let loadToken = 0
    let searchQuery = $state('')
    let ownerFilter = $state('')
    let filtersOpen = $state(false)

    const filtered = $derived.by(() => {
        const query = searchQuery.trim().toLowerCase()
        const f = ownerFilter
        return entries.filter(e => {
            const searchMatch = !query || e.key.toLowerCase().includes(query) || e.str.toLowerCase().includes(query)
            const ownerMatch = !f || (f === UNKNOWN ? !e.owner : e.owner === f)
            return searchMatch && ownerMatch
        })
    })
    const displayed = $derived(filtered.slice(0, LIST_LIMIT))

    const isFiltered = $derived(searchQuery.trim() !== '' || ownerFilter !== '')
    const activeFilterCount = $derived(Number(ownerFilter !== ''))

    const ownerOptions = $derived.by(() => {
        const set = new Set<string>()
        for (const e of entries) if (e.owner) set.add(e.owner)
        return [...set].sort((a, b) => a.localeCompare(b))
    })
    const hasUnknown = $derived(entries.some(e => !e.owner))

    function deletePreview(value: string): string {
        const singleLine = value.replaceAll('\r', '\\r').replaceAll('\n', '\\n').replaceAll('\t', '\\t')
        if (singleLine.length === 0) return language.pluginStorageEmptyValue
        const characters = Array.from(singleLine)
        if (characters.length <= DELETE_PREVIEW_LIMIT) return singleLine
        return characters.slice(0, DELETE_PREVIEW_LIMIT).join('') + '…'
    }

    async function backendSet(
        namespace: PluginStorageBackend,
        key: string,
        value: unknown,
        owner?: string,
    ): Promise<void> {
        if (namespace === 'includedInSave') {
            const db = getDatabase()
            db.pluginCustomStorage ??= {}
            db.pluginCustomStorage[key] = value
            return
        }
        if (namespace === 'localStorage') {
            await new SafeLocalStorage(owner).setItem(key, value as string)
            return
        }
        await new SafeLocalPluginStorage(owner).setItem(key, value)
    }

    async function backendRemove(namespace: PluginStorageBackend, key: string): Promise<void> {
        if (namespace === 'includedInSave') {
            const db = getDatabase()
            db.pluginCustomStorage ??= {}
            delete db.pluginCustomStorage[key]
            removeOwner(key)
        } else if (namespace === 'localStorage') {
            await safeLocal.removeItem(key)
        } else {
            await localForage.removeItem(key)
        }
    }

    async function load() {
        const namespace = backend
        const token = ++loadToken
        loading = true
        loadError = null
        loadProgress = 0
        loadTotal = 0
        entries = []
        try {
            await ensurePluginStorageMigration()
            let keys: string[]
            let read: (key: string) => unknown | Promise<unknown>
            if (namespace === 'includedInSave') {
                const store = $state.snapshot(getDatabase().pluginCustomStorage ?? {}) as Record<string, unknown>
                keys = Object.keys(store)
                read = k => store[k] ?? null
            } else if (namespace === 'localStorage') {
                keys = await safeLocal.keys()
                read = k => safeLocal.getItem(k)
            } else {
                keys = await localForage.keys()
                read = k => localForage.getItem(k)
            }
            if (token !== loadToken) return
            loadTotal = keys.length

            const owners = await getOwners(namespace)
            if (token !== loadToken) return

            await new Promise(r => setTimeout(r))

            const list: Entry[] = []
            for (let i = 0; i < keys.length; i++) {
                const key = keys[i]
                const raw = await read(key)
                const display = describePluginStorageValue(raw)
                list.push({ key, ...display, owner: owners[key] })
                loadProgress = i + 1
                if ((i & 63) === 63) {
                    await new Promise(r => setTimeout(r))
                    if (token !== loadToken) return
                }
            }
            if (token !== loadToken) return
            list.sort((a, b) => a.key.localeCompare(b.key))
            entries = list
        } catch (e) {
            if (token !== loadToken) return
            loadError = e instanceof Error ? e.message : String(e)
            entries = []
        } finally {
            if (token === loadToken) loading = false
        }
    }

    function openEditor(entry: Entry) {
        const namespace = backend
        showPopupEditor({
            value:
                entry.jsonEditable && entry.type !== 'string'
                    ? JSON.stringify(JSON.parse(entry.str), null, 2)
                    : entry.str,
            title: entry.key,
            description: entry.jsonEditable ? undefined : language.pluginStorageReadOnlyDesc,
            formatJson: entry.jsonEditable,
            mode: 'plain',
            commitMode: 'submit',
            metadata: [
                { label: language.pluginStorageMetaType, value: entry.type },
                {
                    label: entry.binarySize ? language.pluginStorageMetaBinarySize : language.pluginStorageMetaSize,
                    value: formatBytes(entry.size),
                },
                ...(entry.mimeType ? [{ label: language.pluginStorageMetaMime, value: entry.mimeType }] : []),
                ...(!entry.binarySize
                    ? [{ label: language.pluginStorageMetaChars, value: entry.str.length.toLocaleString() }]
                    : []),
                ...(!entry.jsonEditable
                    ? [{ label: language.pluginStorageMetaAccess, value: language.pluginStorageReadOnly }]
                    : []),
                { label: language.pluginStorageOwner, value: entry.owner ?? language.pluginStorageOwnerUnknown },
            ],
            ...(entry.jsonEditable ? { onCommit: (editText: string) => saveEdit(namespace, entry, editText) } : {}),
        })
    }

    async function saveEdit(namespace: PluginStorageBackend, entry: Entry, editText: string): Promise<boolean> {
        try {
            let saveValue: unknown
            if (entry.type === 'string') {
                saveValue = editText
            } else {
                try {
                    saveValue = JSON.parse(editText)
                } catch {
                    saveValue = editText
                }
            }
            await backendSet(namespace, entry.key, saveValue, entry.owner)
            const savedKey = entry.key
            await load()
            notifySuccess(language.pluginStorageSaved(savedKey))
            return true
        } catch (e) {
            notifyError(e instanceof Error ? e.message : String(e))
            return false
        }
    }

    async function removeEntry(entry: Entry) {
        const namespace = backend
        const ok = await alertConfirm(
            language.pluginStorageDeleteConfirm(entry.key),
            language.pluginStorageValuePreview(deletePreview(entry.str)),
        )
        if (!ok) return
        try {
            await backendRemove(namespace, entry.key)
            await load()
            notifySuccess(language.pluginStorageDeleted)
        } catch (e) {
            notifyError(e instanceof Error ? e.message : String(e))
        }
    }

    async function removeFiltered() {
        // Keep the deletion set and namespace stable while confirmation is open.
        const namespace = backend
        const targets = isFiltered ? displayed.slice() : entries.slice()
        if (targets.length === 0) return

        const isAll = targets.length === entries.length
        const backendLabel = backendInfo.label()
        const msg = isAll
            ? language.pluginStorageBulkDeleteAllConfirm(backendLabel, targets.length)
            : language.pluginStorageBulkDeleteConfirm(backendLabel, targets.length)
        const ok = await alertConfirm(msg)
        if (!ok) return

        try {
            for (const entry of targets) await backendRemove(namespace, entry.key)
            await load()
            notifySuccess(language.pluginStorageBulkDeleted(targets.length))
        } catch (e) {
            notifyError(e instanceof Error ? e.message : String(e))
            // Re-sync the UI to whatever actually got removed on partial failure.
            await load()
        }
    }

    let loadedBackend: PluginStorageBackend | null = null
    $effect(() => {
        const currentBackend = backend
        if (currentBackend === loadedBackend) return
        loadedBackend = currentBackend
        searchQuery = ''
        ownerFilter = ''
        load()
    })
</script>

<div class="flex flex-col gap-3 mb-4">
    <SettingLayout
        variant="filter"
        title={language.systemLogsFilters}
        bind:open={filtersOpen}
        activeCount={activeFilterCount}
    >
        <div class="flex flex-nowrap items-start gap-2 overflow-x-auto pb-1">
            <div class="flex flex-col gap-1 text-xs text-subtext min-w-32 flex-1">
                <span>{language.pluginStorageLocation}</span>
                <Select bind:value={backend} size="sm">
                    {#each BACKENDS as item (item.id)}<SelectOption value={item.id}>{item.label()}</SelectOption>{/each}
                </Select>
                <span class="leading-relaxed opacity-70">{backendInfo.desc()}</span>
            </div>
            <div class="flex flex-col gap-1 text-xs text-subtext min-w-32 flex-1">
                <span>{language.pluginStorageOwner}</span>
                <Select bind:value={ownerFilter} size="sm">
                    <SelectOption value="">{language.inlayGallery.inlayFilterAll}</SelectOption>
                    {#each ownerOptions as p (p)}<SelectOption value={p}>{p}</SelectOption>{/each}
                    {#if hasUnknown}<SelectOption value={UNKNOWN}>
                            {language.pluginStorageOwnerUnknown}
                        </SelectOption>{/if}
                </Select>
            </div>
        </div>
    </SettingLayout>

    <SettingLayout variant="search">
        <Input bind:value={searchQuery} placeholder={language.pluginStorageSearch} />
        {#snippet control()}
            <Button
                variant="destructive"
                size="default"
                onclick={removeFiltered}
                disabled={loading || filtered.length === 0}
            >
                <Trash2Icon />
                {isFiltered ? language.pluginStorageBulkDeleteShown : language.deleteAll}
            </Button>
        {/snippet}
    </SettingLayout>
</div>

<SettingLayout variant="status" shownCount={displayed.length} totalCount={filtered.length} />

<SettingLayout variant="list">
    {#if loading}
        <div class="flex flex-col items-center gap-3 text-subtext text-sm py-12">
            <RefreshCwIcon size={20} class="animate-spin" />
            <span class="tabular-nums">
                {loadTotal > 0 ? `${loadProgress} / ${loadTotal}` : language.systemLogsLoading}
            </span>
            {#if loadTotal > 0}
                <div class="w-48 h-1 rounded-full bg-darkborderc/50 overflow-hidden">
                    <div
                        class="h-full bg-primary transition-[width] duration-150"
                        style="width: {Math.round((loadProgress / loadTotal) * 100)}%"
                    ></div>
                </div>
            {/if}
        </div>
    {:else if loadError}
        <div class="text-subtext text-sm text-center py-12">
            {language.pluginStorageLoadError}<br />
            <span class="text-xs opacity-60">{loadError}</span>
        </div>
    {:else if displayed.length === 0}
        {#if isFiltered}
            <EmptyState layout="section" density="spacious" />
        {:else}
            <EmptyState title={language.pluginStorageEmpty} description="" layout="section" density="spacious" />
        {/if}
    {:else}
        {#each displayed as entry (entry.key)}
            <SettingLayout
                variant="item"
                interactive
                onclick={() => openEditor(entry)}
                onkeydown={e => {
                    if (e.key === 'Enter') openEditor(entry)
                }}
            >
                <div class="flex flex-1 min-w-0 flex-col gap-1">
                    <span class="font-mono text-sm text-maintext truncate" title={entry.key}>{entry.key}</span>
                    <div class="flex items-center gap-2 min-w-0 text-xs text-subtext">
                        <span class="truncate">{entry.owner ?? language.pluginStorageOwnerUnknown}</span>
                        <span aria-hidden="true">·</span>
                        <span class="uppercase tracking-wide shrink-0">{entry.type}</span>
                        <span aria-hidden="true">·</span>
                        <span class="shrink-0 tabular-nums">{formatBytes(entry.size)}</span>
                        {#if entry.mimeType}
                            <span aria-hidden="true">·</span>
                            <span class="truncate max-w-40" title={entry.mimeType}>{entry.mimeType}</span>
                        {/if}
                    </div>
                </div>
                {#snippet control()}<button
                        class="shrink-0 p-1 text-subtext risu-interactive-danger transition-colors cursor-pointer"
                        aria-label={language.delete}
                        onclick={e => {
                            e.stopPropagation()
                            removeEntry(entry)
                        }}
                    >
                        <Trash2Icon size={18} />
                    </button>{/snippet}
            </SettingLayout>
        {/each}
    {/if}
</SettingLayout>
