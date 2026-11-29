<script lang="ts">
    import { WaypointsIcon } from "@lucide/svelte";
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte';

    import { language } from "src/lang";
    import PresetPickerLayout from "src/lib/UI/PresetPickerLayout.svelte";
    import PresetPickerActions from "src/lib/UI/PresetPickerActions.svelte";
    import InlineEditableName from "../../../UI/components/InlineEditableName.svelte";
    import Switch from "../../../UI/components/Switch.svelte";
    import { requestImmediateSave } from "src/ts/globalApi.svelte";
    import { AddonSettingsTab, openAddonSettings } from "src/ts/routing";
    import { DBState, invalidateDisplay, selIdState } from "src/ts/stores.svelte";
    import { removePresetTag, togglePresetTag } from "src/ts/preset/tags";
    import { movePresetItem } from "src/ts/preset/collection";

    interface Props {
        open?: boolean;
        onSelect?: (id: string) => void;
        alertMode?: boolean;
        folderManagement?: boolean;
        onCreateModule?: () => void;
        onImportModule?: () => void;
        onDuplicateModule?: (index: number) => void;
        onExportModule?: (index: number) => void;
        onDeleteModule?: (index: number) => void;
    }

    let {
        open = $bindable(true),
        onSelect,
        alertMode = false,
        folderManagement = false,
        onCreateModule,
        onImportModule,
        onDuplicateModule,
        onExportModule,
        onDeleteModule,
    }: Props = $props();
    let moduleSearch = $state('');
    let selectedFolder = $state('all');
    let visibleModuleIndexes = $state<number[]>([]);
    let emptyModuleMessage = $state('');
    const moduleTags = $derived(DBState.db.moduleTags ?? []);

    function currentCharacter() {
        return DBState.db.characters[selIdState.selId];
    }

    function currentChat() {
        const character = currentCharacter();
        return character?.chats?.[getChatPage(character)];
    }

    function isGlobal(moduleId: string) {
        return DBState.db.enabledModules.includes(moduleId);
    }

    function isPrimary(moduleId: string) {
        return currentChat()?.modules?.includes(moduleId) ?? false;
    }

    function isScoped(moduleId: string) {
        return currentCharacter()?.modules?.includes(moduleId) ?? false;
    }

    function setPrimary(moduleId: string, checked: boolean) {
        if (isGlobal(moduleId)) return;
        const chat = currentChat();
        const character = currentCharacter();
        if (!chat || !character) return;
        chat.modules ??= [];
        character.modules ??= [];

        if (checked) {
            if (!chat.modules.includes(moduleId)) chat.modules = [...chat.modules, moduleId];
            character.modules = character.modules.filter((id) => id !== moduleId);
        } else {
            // The switch represents both scopes, so turning it off must clear
            // a previously selected character-scoped value as well.
            chat.modules = chat.modules.filter((id) => id !== moduleId);
            character.modules = character.modules.filter((id) => id !== moduleId);
        }
        invalidateDisplay();
    }

    function toggleScoped(moduleId: string, event: MouseEvent) {
        event.preventDefault();
        event.stopPropagation();
        if (isGlobal(moduleId)) return;
        const character = currentCharacter();
        const chat = currentChat();
        if (!character || !chat) return;
        character.modules ??= [];
        chat.modules ??= [];
        if (character.modules.includes(moduleId) || chat.modules.includes(moduleId)) {
            // Match lorebook's three-state behavior: changing scope always
            // passes through neutral instead of replacing the active scope.
            character.modules = character.modules.filter((id) => id !== moduleId);
            chat.modules = chat.modules.filter((id) => id !== moduleId);
        } else {
            character.modules = [...character.modules, moduleId];
        }
        invalidateDisplay();
    }

    function moveModule(fromIndex: number, toIndex: number) {
        const result = movePresetItem(DBState.db.modules, -1, fromIndex, toIndex);
        if (!result.changed) return;
        DBState.db.modules = result.items;
        void requestImmediateSave();
    }

    function assignModuleToTag(index: number, tagId: string | undefined) {
        const rmodule = DBState.db.modules[index];
        if (!rmodule) return;
        rmodule.tagIds = togglePresetTag(rmodule.tagIds, tagId);
        DBState.db.modules = [...DBState.db.modules];
        void requestImmediateSave();
    }

    function selectModule(index: number) {
        const rmodule = DBState.db.modules[index];
        if (!rmodule) return;
        if (folderManagement) return;
        if (alertMode) onSelect?.(rmodule.id);
    }

    function openModuleSettings() {
        openAddonSettings(AddonSettingsTab.Module);
        closePicker();
    }

    function closePicker() {
        open = false;
        onSelect?.('');
    }
</script>

<PresetPickerLayout
    title={language.modules}
    titleHelpKey={folderManagement ? undefined : 'chatModulesInfo'}
    folders={moduleTags}
    itemFolderIds={DBState.db.modules.map((rmodule) => rmodule.tagIds)}
    organizationKind="tag"
    organizationUndoKeys={['modules', 'moduleTags']}
    itemNames={DBState.db.modules.map((rmodule) => rmodule.name)}
    itemSearchTexts={DBState.db.modules.map((rmodule) => `${rmodule.name}\n${rmodule.description ?? ''}`)}
    searchPlaceholder={language.search}
    itemDragDataKey="moduleIndex"
    bind:selectedFolder
    bind:searchQuery={moduleSearch}
    bind:visibleItemIndexes={visibleModuleIndexes}
    bind:emptyMessage={emptyModuleMessage}
    onMoveItem={moveModule}
    onSelectItem={selectModule}
    onDuplicateItem={folderManagement ? onDuplicateModule : undefined}
    onExportItem={folderManagement ? onExportModule : undefined}
    onDeleteItem={folderManagement ? onDeleteModule : undefined}
    itemDeleteLabel={language.moduleDeleteAction}
    showDuplicateItem={(index) => !DBState.db.modules[index]?.mcp}
    showExportItem={(index) => !DBState.db.modules[index]?.mcp}
    bind:open
    onRequestClose={onSelect ? closePicker : undefined}
    onFoldersChange={(next) => {
        DBState.db.moduleTags = next;
        void requestImmediateSave();
    }}
    onAssignItem={assignModuleToTag}
    onDeleteFolder={(tagId) => {
        DBState.db.modules = DBState.db.modules.map((rmodule) =>
            ({ ...rmodule, tagIds: removePresetTag(rmodule.tagIds, tagId) })
        );
        void requestImmediateSave();
    }}
    configure={folderManagement ? undefined : openModuleSettings}
    itemRenameable={folderManagement}
>
    {#snippet itemContent(index, renameController)}
        {const rmodule = $derived(DBState.db.modules[index])}
        {#if rmodule.mcp}
            <WaypointsIcon size={18} class="mr-2 shrink-0 text-subtext" />
        {/if}
        <InlineEditableName
            controller={renameController}
            bind:value={DBState.db.modules[index].name}
            size="default"
            editorLeadingInset={rmodule.mcp ? 'border' : 'row'}
            placeholder="string"
            disabled={!folderManagement}
            onActivate={() => selectModule(index)}
        >
            {#snippet display()}
                <span class="min-w-0 truncate">
                    <span class:isModuleGlobal={isGlobal(rmodule.id)}>{rmodule.name}</span>
                    {#if rmodule.description}
                        <span class="text-subtext"> / {rmodule.description}</span>
                    {/if}
                </span>
            {/snippet}
        </InlineEditableName>

        {#if !alertMode && !folderManagement}
            <!-- The switch is chat-scoped on left click and character-scoped on right click/long press. -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <div
                class="mr-1 flex shrink-0 items-center"
                role="presentation"
                onclick={(event) => event.stopPropagation()}
                oncontextmenu={(event) => toggleScoped(rmodule.id, event)}
                title={language.chatModulesInfo}
            >
                <Switch
                    checked={isPrimary(rmodule.id) || isScoped(rmodule.id)}
                    disabled={isGlobal(rmodule.id)}
                    className={isScoped(rmodule.id) && !isPrimary(rmodule.id) ? 'data-[state=checked]:bg-scoped' : ''}
                    onCheckedChange={(checked) => setPrimary(rmodule.id, checked)}
                />
            </div>
        {/if}
    {/snippet}

    {#if folderManagement}
        <PresetPickerActions
            onCreate={onCreateModule}
            onImport={onImportModule}
        />
    {/if}

</PresetPickerLayout>

<style>
    .isModuleGlobal {
        color: var(--risu-theme-subtext);
    }
</style>
