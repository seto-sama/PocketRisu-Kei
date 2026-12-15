<script lang="ts">
    import { contextAction } from 'src/ts/gui/longtouch'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { language } from 'src/lang'
    import SettingPage from '../../../UI/components/SettingPage.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'

    import { DBState } from 'src/ts/stores.svelte'
    import Button from '../../../UI/components/Button.svelte'
    import Switch from '../../../UI/components/Switch.svelte'
    import PresetPickerLayout from 'src/lib/UI/PresetPickerLayout.svelte'
    import ModuleMenu from 'src/lib/Setting/Pages/Module/ModuleMenu.svelte'
    import { exportModuleLegacy, type RisuModule } from 'src/ts/process/modules'
    import { exportModule, importModule } from 'src/ts/characterCards'
    import { setGlobalModuleEnabled } from 'src/ts/process/moduleSelection'
    import { deleteModuleWithUndo } from 'src/ts/settingsUndo'
    import {
        BotIcon,
        DownloadIcon,
        TagsIcon,
        TrashIcon,
        GlobeIcon,
        PlusIcon,
        UploadIcon,
        Undo2Icon,
        UserRoundIcon,
        WaypointsIcon,
    } from '@lucide/svelte'
    import { alertConfirm, alertError, alertSelect, notifySuccess } from 'src/ts/alert.svelte'
    import Input from '../../../UI/components/Input.svelte'
    import { builtInMCPIds, importMCPModule, type BuiltInMCPId } from 'src/ts/process/mcp/mcp'
    import { convertModuleToCharacter } from 'src/ts/interchangeability'
    import { checkCharOrder, requestImmediateSave } from 'src/ts/globalApi.svelte'
    import { getCharImage } from 'src/ts/characters'
    import IconButton from '../../../UI/components/IconButton.svelte'
    import IconButtonGroup from '../../../UI/components/IconButtonGroup.svelte'
    import SortableList from '../../../UI/components/SortableList.svelte'
    import ModelPresetList from 'src/lib/UI/ModelPresetList.svelte'
    import { openSettings, SettingsRoute } from 'src/ts/routing'
    import Dialog from '../../../UI/components/Dialog.svelte'
    import Select from '../../../UI/components/Select.svelte'
    import SelectOption from '../../../UI/components/SelectOption.svelte'
    import ModuleChatMenu from 'src/lib/Setting/Pages/Module/ModuleChatMenu.svelte'
    import AvatarFallback from 'src/lib/UI/AvatarFallback.svelte'
    import { removeTagFromItems, toggleItemTag } from 'src/ts/preset/tags'
    import { isEventFromInteractiveChild } from 'src/lib/utils'
    import {
        appendPresetItem,
        clonePresetWithNewId,
        duplicatePresetItem,
        reorderPresetSubset,
    } from 'src/ts/preset/collection'
    import { createEntityId } from 'src/ts/id'
    let tempModule: RisuModule = $state({
        name: '',
        description: '',
        id: createEntityId(),
    })
    let moduleSearch = $state('')
    let modelBindingMode = $state(false)
    let moduleFolderManagementOpen = $state(false)
    let personaModuleTarget: RisuModule | null = $state(null)
    let personaModuleSelection: string[] = $state([])
    let personaFolder = $state('all')
    let personaSearch = $state('')
    let visiblePersonaIndexes = $state<number[]>([])
    let emptyPersonaMessage = $state('')
    let mcpImportOpen = $state(false)
    let mcpImportSource = $state<string>(builtInMCPIds[0])
    let customMCPAddress = $state('')
    let mcpImporting = $state(false)
    const personaTags = $derived(DBState.db.personaTags ?? [])
    const selectedMCPAddress = $derived(mcpImportSource === 'custom' ? customMCPAddress.trim() : mcpImportSource)
    const selectedMCPAlreadyImported = $derived(
        !!selectedMCPAddress && DBState.db.modules.some(rmodule => rmodule.mcp?.url === selectedMCPAddress),
    )
    DBState.db.moduleModelBindings ??= {}
    let {
        embedded = false,
        view = 'modules',
        mode = $bindable(0),
    }: {
        embedded?: boolean
        view?: 'modules' | 'mcp'
        mode?: number
    } = $props()

    function filteredModules(modules: RisuModule[], search: string) {
        const normalized = search.trim().toLowerCase()
        return modules
            .map((rmodule, index) => ({ rmodule, index }))
            .filter(({ rmodule }) => {
                if (view === 'mcp' ? !rmodule.mcp : !!rmodule.mcp) return false
                if (!normalized) return true
                return rmodule.name.toLowerCase().includes(normalized)
            })
    }

    function toggleGlobalModule(event: MouseEvent, moduleId: string) {
        event.stopPropagation()
        setGlobalModuleEnabled(DBState.db, moduleId, !DBState.db.enabledModules.includes(moduleId))
        void requestImmediateSave()
    }

    const visibleModules = $derived(filteredModules(DBState.db.modules, moduleSearch))
    const managedModuleCount = $derived(
        DBState.db.modules.filter(rmodule => (view === 'mcp' ? !!rmodule.mcp : !rmodule.mcp)).length,
    )

    function ensurePersonaIds() {
        for (const persona of DBState.db.personas) {
            persona.id ??= createEntityId()
        }
    }

    function getPersonaEnabledModules() {
        DBState.db.personaEnabledModules ??= {}
        return DBState.db.personaEnabledModules
    }

    function hasPersonaEnabledModule(moduleId: string) {
        const map = DBState.db.personaEnabledModules ?? {}
        return DBState.db.personas.some(persona => persona.id && map[persona.id]?.includes(moduleId))
    }

    function isModuleIntegrated(rmodule: RisuModule) {
        return !!(
            rmodule.namespace &&
            DBState.db.moduleIntergration
                ?.split(',')
                .map(s => s.trim())
                .includes(rmodule.namespace)
        )
    }

    function globalButtonClass(rmodule: RisuModule) {
        if (hasPersonaEnabledModule(rmodule.id)) return 'cursor-pointer text-scoped'
        if (DBState.db.enabledModules.includes(rmodule.id)) return 'cursor-pointer text-primary'
        if (isModuleIntegrated(rmodule)) return 'text-highlight risu-interactive-accent cursor-pointer'
        return 'text-subtext risu-interactive-accent cursor-pointer'
    }

    function setModuleModelBinding(moduleId: string, presetId: string) {
        const bindings = { ...(DBState.db.moduleModelBindings ?? {}) }
        if (presetId) bindings[moduleId] = presetId
        else delete bindings[moduleId]
        DBState.db.moduleModelBindings = bindings
    }

    function openPersonaModuleModal(rmodule: RisuModule, e: MouseEvent) {
        e.preventDefault()
        e.stopPropagation()
        ensurePersonaIds()
        const map = getPersonaEnabledModules()
        personaModuleTarget = rmodule
        personaFolder = 'all'
        personaSearch = ''
        personaModuleSelection = DBState.db.personas
            .map(persona => persona.id)
            .filter((id): id is string => !!id && map[id]?.includes(rmodule.id))
    }

    function setPersonaModuleSelection(personaId: string, checked: boolean) {
        let next: string[]
        if (checked) {
            next = personaModuleSelection.includes(personaId)
                ? personaModuleSelection
                : [...personaModuleSelection, personaId]
        } else {
            next = personaModuleSelection.filter(id => id !== personaId)
        }
        personaModuleSelection = next
        savePersonaModuleSelection(next)
    }

    function togglePersonaModuleSelection(index: number) {
        const personaId = DBState.db.personas[index]?.id
        if (!personaId) return
        setPersonaModuleSelection(personaId, !personaModuleSelection.includes(personaId))
    }

    function closePersonaModuleModal() {
        personaModuleTarget = null
        personaModuleSelection = []
    }

    function savePersonaModuleSelection(selectedPersonaIds: string[]) {
        if (!personaModuleTarget) return
        const moduleId = personaModuleTarget.id
        const selected = new Set(selectedPersonaIds)
        const map = { ...getPersonaEnabledModules() }
        for (const persona of DBState.db.personas) {
            if (!persona.id) continue
            const modules = new Set(map[persona.id] ?? [])
            if (selected.has(persona.id)) {
                modules.add(moduleId)
            } else {
                modules.delete(moduleId)
            }
            const nextModules = Array.from(modules)
            if (nextModules.length > 0) {
                map[persona.id] = nextModules
            } else {
                delete map[persona.id]
            }
        }
        DBState.db.personaEnabledModules = map
        void requestImmediateSave()
    }

    function openPersonaSettings() {
        closePersonaModuleModal()
        openSettings(SettingsRoute.Persona)
    }

    function reorderModules(orderedIds: string[]) {
        const result = reorderPresetSubset(DBState.db.modules, -1, orderedIds)
        if (result.changed) DBState.db.modules = result.items
    }

    function startCreateModule() {
        tempModule = {
            name: '',
            description: '',
            id: createEntityId(),
        }
        mode = 1
    }

    function duplicateModule(index: number) {
        if (DBState.db.modules[index]?.mcp) return
        const result = duplicatePresetItem(
            DBState.db.modules,
            index,
            source => {
                const duplicate = clonePresetWithNewId(source)
                duplicate.name = `${source.name} ${language.copy}`
                return duplicate
            },
            index + 1,
        )
        if (!result.changed) return
        DBState.db.modules = result.items
        void requestImmediateSave()
        notifySuccess(language.moduleDuplicated)
    }

    async function downloadModule(index: number) {
        const rmodule = DBState.db.modules[index]
        if (!rmodule || rmodule.mcp) return
        try {
            const selection = parseInt(await alertSelect([`CharX (${language.recommended})`, `RisuM (Legacy)`]))
            if (selection === 0) await exportModule(rmodule)
            else if (selection === 1) await exportModuleLegacy(rmodule)
        } catch (error) {
            alertError(error)
        }
    }

    async function deleteModule(index: number) {
        const rmodule = DBState.db.modules[index]
        if (!rmodule || !(await alertConfirm(language.deleteConfirm(rmodule.name)))) return

        deleteModuleWithUndo(rmodule.id)
    }

    function editModule(rmodule: RisuModule) {
        if (rmodule.mcp) return
        tempModule = rmodule
        mode = 2
    }

    function finishEditingModule() {
        if (mode === 2) void requestImmediateSave()
        mode = 0
    }

    function builtInMCPLabel(id: BuiltInMCPId): string {
        switch (id) {
            case 'internal:aiaccess':
                return language.mcpImport.builtIn.aiAccess
            case 'internal:risuai':
                return language.mcpImport.builtIn.risuAccess
            case 'internal:fs':
                return language.mcpImport.builtIn.fileSystem
            case 'internal:googlesearch':
                return language.mcpImport.builtIn.googleSearch
            case 'internal:dice':
                return language.mcpImport.builtIn.dice
            case 'internal:graphmem':
                return language.mcpImport.builtIn.graphMemory
        }
    }

    function openMCPImportDialog() {
        mcpImportSource = builtInMCPIds[0]
        customMCPAddress = ''
        mcpImportOpen = true
    }

    async function submitMCPImport() {
        if (!selectedMCPAddress || selectedMCPAlreadyImported || mcpImporting) return
        mcpImporting = true
        try {
            if (await importMCPModule(selectedMCPAddress)) {
                mcpImportOpen = false
            }
        } finally {
            mcpImporting = false
        }
    }
</script>

{#if mode === 0}
    <SettingPage title={embedded ? undefined : view === 'mcp' ? 'MCP' : language.module.plural}>
        <SettingLayout variant="search" className="mb-4">
            <Input className="min-w-0 grow" placeholder={language.search} bind:value={moduleSearch} />
            {#snippet control()}
                <IconButtonGroup size="lg">
                    {#if view === 'modules'}
                        <IconButton
                            onclick={startCreateModule}
                            title={language.createModule}
                            aria-label={language.createModule}
                        >
                            <PlusIcon />
                        </IconButton>
                        <IconButton
                            title={language.importModule}
                            aria-label={language.importModule}
                            onclick={() => {
                                void importModule()
                            }}
                            data-file-picker
                        >
                            <UploadIcon />
                        </IconButton>
                        <IconButton
                            className={modelBindingMode ? 'text-primary' : 'text-subtext'}
                            title={language.moduleModelBindingEnable}
                            aria-label={language.moduleModelBindingEnable}
                            onclick={() => {
                                modelBindingMode = !modelBindingMode
                            }}
                        >
                            <BotIcon />
                        </IconButton>
                        <IconButton
                            title={language.moduleTagManagement}
                            aria-label={language.moduleTagManagement}
                            onclick={() => (moduleFolderManagementOpen = true)}
                        >
                            <TagsIcon />
                        </IconButton>
                    {:else}
                        <IconButton title={language.mcpImport.title} onclick={openMCPImportDialog}>
                            <WaypointsIcon />
                        </IconButton>
                    {/if}
                </IconButtonGroup>
            {/snippet}
        </SettingLayout>

        <SortableList
            className="contain w-full max-w-full flex flex-col gap-3 flex-1 overflow-y-auto"
            onReorder={reorderModules}
        >
            {#if moduleSearch.trim() && visibleModules.length === 0}
                <EmptyState layout="section" />
            {:else if managedModuleCount === 0}
                <EmptyState
                    title={view === 'mcp' ? language.noMCP : language.noModules}
                    description=""
                    layout="section"
                />
            {:else}
                {#each visibleModules as { rmodule, index } (rmodule.id)}
                    <div
                        data-sortable-key={rmodule.id}
                        class={`flex ${modelBindingMode ? 'flex-wrap' : ''} items-center text-maintext border border-darkborderc rounded-md p-3 risu-interactive-surface transition-colors text-left cursor-grab active:cursor-grabbing`}
                        role="button"
                        tabindex="0"
                        onclick={() => editModule(rmodule)}
                        onkeydown={event => {
                            if (isEventFromInteractiveChild(event)) return
                            if (event.key !== 'Enter' && event.key !== ' ') return
                            event.preventDefault()
                            editModule(rmodule)
                        }}
                    >
                        <div class={`flex flex-col min-w-0 grow ${modelBindingMode ? 'basis-full sm:basis-0' : ''}`}>
                            <span class="text-sm text-maintext truncate flex items-center gap-1.5">
                                {#if rmodule.mcp}
                                    <WaypointsIcon size={16} class="shrink-0 text-subtext" />
                                {/if}
                                <span class="truncate">{rmodule.name}</span>
                            </span>
                            <span class="text-xs text-subtext truncate">
                                {rmodule.description || 'No description provided'}
                            </span>
                        </div>
                        <div
                            role="toolbar"
                            tabindex="-1"
                            aria-label={rmodule.name}
                            class={`no-sort shrink-0 ${modelBindingMode ? 'w-full sm:w-auto mt-2 sm:mt-0' : 'ml-2'} flex flex-wrap items-center justify-end gap-2`}
                            onclick={e => e.stopPropagation()}
                        >
                            {#if modelBindingMode && !rmodule.mcp}
                                <ModelPresetList
                                    compact
                                    blankable
                                    blankLabel={language.bindingNone}
                                    value={DBState.db.moduleModelBindings[rmodule.id] ?? ''}
                                    onChange={presetId => setModuleModelBinding(rmodule.id, presetId)}
                                />
                            {:else}
                                <IconButtonGroup size="default">
                                    <IconButton
                                        className={globalButtonClass(rmodule)}
                                        title={language.enableGlobal}
                                        {@attach contextAction(e => openPersonaModuleModal(rmodule, e))}
                                        onclick={event => toggleGlobalModule(event, rmodule.id)}
                                    >
                                        <GlobeIcon />
                                    </IconButton>
                                    {#if !rmodule.mcp}
                                        <IconButton
                                            title={language.download}
                                            onclick={e => {
                                                e.stopPropagation()
                                                void downloadModule(index)
                                            }}
                                        >
                                            <DownloadIcon />
                                        </IconButton>
                                    {/if}
                                    <IconButton
                                        tone="destructive"
                                        title={language.delete}
                                        onclick={e => {
                                            e.stopPropagation()
                                            void deleteModule(index)
                                        }}
                                    >
                                        <TrashIcon />
                                    </IconButton>
                                </IconButtonGroup>
                            {/if}
                        </div>
                    </div>
                {/each}
            {/if}
        </SortableList>

        {#if personaModuleTarget}
            <PresetPickerLayout
                title={language.personaModuleBinding}
                titleHelpKey="personaModuleBinding"
                folders={personaTags}
                itemFolderIds={DBState.db.personas.map(persona => persona.tagIds)}
                organizationKind="tag"
                organizationUndoKeys={['personas', 'personaTags']}
                itemNames={DBState.db.personas.map(persona => persona.name ?? '')}
                itemSearchTexts={DBState.db.personas.map(persona => `${persona.name ?? ''}\n${persona.note ?? ''}`)}
                searchPlaceholder={language.personaSearch}
                itemDragDataKey="personaModuleIndex"
                bind:selectedFolder={personaFolder}
                bind:searchQuery={personaSearch}
                bind:visibleItemIndexes={visiblePersonaIndexes}
                bind:emptyMessage={emptyPersonaMessage}
                onRequestClose={closePersonaModuleModal}
                onSelectItem={togglePersonaModuleSelection}
                onFoldersChange={next => {
                    DBState.db.personaTags = next
                    void requestImmediateSave()
                }}
                onAssignItem={(index, tagId) => {
                    if (!DBState.db.personas[index]) return
                    DBState.db.personas = toggleItemTag(DBState.db.personas, index, tagId)
                    void requestImmediateSave()
                }}
                onDeleteFolder={tagId => {
                    DBState.db.personas = removeTagFromItems(DBState.db.personas, tagId)
                    void requestImmediateSave()
                }}
                configure={openPersonaSettings}
            >
                {#snippet itemContent(index)}
                    {const persona = $derived(DBState.db.personas[index])}
                    <div class="mr-2 h-7 w-7 shrink-0 overflow-hidden rounded-md">
                        {#if persona.icon && !DBState.db.hideAllImages}
                            {#await getCharImage(persona.icon, 'css') then imageStyle}
                                <div class="h-full w-full bg-cover bg-center" style={imageStyle}></div>
                            {/await}
                        {:else}
                            <AvatarFallback className="h-full w-full" iconSize={16} />
                        {/if}
                    </div>
                    <div class="min-w-0 grow truncate">
                        <span>{persona.name}</span>
                        {#if persona.note}<span class="text-subtext"> / {persona.note}</span>{/if}
                    </div>
                    <Switch checked={!!persona.id && personaModuleSelection.includes(persona.id)} className="mr-1" />
                {/snippet}
            </PresetPickerLayout>
        {/if}

        {#if moduleFolderManagementOpen}
            <ModuleChatMenu
                folderManagement
                bind:open={moduleFolderManagementOpen}
                onCreateModule={startCreateModule}
                onImportModule={importModule}
                onDuplicateModule={duplicateModule}
                onExportModule={downloadModule}
                onDeleteModule={deleteModule}
            />
        {/if}
    </SettingPage>
{:else}
    <SettingPage>
        <ModuleMenu bind:currentModule={tempModule}>
            {#snippet control()}
                <IconButtonGroup size="lg">
                    {#if mode === 2 && tempModule.name !== ''}
                        <IconButton
                            className="text-subtext"
                            title={language.convertToCharacter}
                            aria-label={language.convertToCharacter}
                            onclick={async () => {
                                if (
                                    !(await alertConfirm(
                                        language.convertModuleToCharacterConfirm.replace('{}', tempModule.name),
                                    ))
                                )
                                    return
                                const char = convertModuleToCharacter(tempModule)
                                DBState.db.characters.push(char)
                                checkCharOrder()
                                void requestImmediateSave()
                                notifySuccess(language.successfullyConverted)
                            }}
                        >
                            <UserRoundIcon />
                        </IconButton>
                    {/if}
                    <IconButton
                        className="text-subtext"
                        title={language.backToList}
                        aria-label={language.backToList}
                        data-risu-dialog-close
                        onclick={finishEditingModule}
                    >
                        <Undo2Icon />
                    </IconButton>
                </IconButtonGroup>
            {/snippet}
        </ModuleMenu>
        {#if mode === 1}
            <Button
                className="mt-6"
                onclick={() => {
                    DBState.db.modules = appendPresetItem(DBState.db.modules, tempModule).items
                    moduleFolderManagementOpen = false
                    notifySuccess(language.moduleCreated)
                    mode = 0
                }}
            >
                {language.createModule}
            </Button>
        {/if}
    </SettingPage>
{/if}

<Dialog bind:open={mcpImportOpen} size="default" dismissible={!mcpImporting} closable={!mcpImporting}>
    {#snippet title()}{language.mcpImport.title}{/snippet}
    {#snippet description()}{language.mcpImport.description}{/snippet}

    <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-1.5">
            <span class="text-sm text-subtext">{language.mcpImport.source}</span>
            <Select bind:value={mcpImportSource}>
                {#each builtInMCPIds as id (id)}
                    <SelectOption value={id}>{builtInMCPLabel(id)} ({id})</SelectOption>
                {/each}
                <SelectOption value="custom">{language.mcpImport.customSource}</SelectOption>
            </Select>
        </div>

        {#if mcpImportSource === 'custom'}
            <label class="flex flex-col gap-1.5">
                <span class="text-sm text-subtext">{language.mcpImport.address}</span>
                <Input bind:value={customMCPAddress} placeholder={language.mcpImport.addressPlaceholder} fullwidth />
            </label>
        {/if}

        {#if selectedMCPAlreadyImported}
            <p class="text-sm text-warning">{language.mcpImport.alreadyImported}</p>
        {/if}
    </div>

    {#snippet footer()}
        <Button variant="outline" onclick={() => (mcpImportOpen = false)} disabled={mcpImporting}>
            {language.cancel}
        </Button>
        <Button onclick={submitMCPImport} disabled={!selectedMCPAddress || selectedMCPAlreadyImported || mcpImporting}>
            {language.import}
        </Button>
    {/snippet}
</Dialog>
