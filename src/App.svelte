<script lang="ts">
    import { Buffer } from 'buffer'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte';

    import { DynamicGUI, LoadingStatusState, popupStore, popUpEditorStore, uiState, overlayState, selIdState } from './ts/stores.svelte';
    import Sidebar from './lib/SideBars/Sidebar.svelte';
    import { DBState } from './ts/stores.svelte';
    import ChatScreen from './lib/ChatScreens/ChatScreen.svelte';
    import AlertComp from './lib/Others/AlertComp.svelte';
    import RealmPopUp from './lib/UI/Realm/RealmPopUp.svelte';
    import FolderSettingsDialog from './lib/SideBars/FolderSettingsDialog.svelte';
    import GridChars from './lib/Others/GridCatalog.svelte';
    import ServerDrive from './lib/Others/ServerDrive.svelte';
    import Dialog from './lib/UI/components/Dialog.svelte';
    import BookmarkList from './lib/Others/BookmarkList.svelte';
    import KeiClipboardPicker from './lib/Others/KeiClipboardPicker.svelte';
    import Settings from './lib/Setting/Settings.svelte';
    import { showRealmInfoStore, importCharacterProcess } from './ts/characterCards';
    import { getDatabase, setDatabase } from './ts/storage/database.svelte';
    import { importPreset } from './ts/preset/presetFiles';
    import { readModule } from './ts/process/modules';
    import { notifySuccess } from './ts/alert.svelte';
    import { language } from './lang';
    import SavePopupIconComp from './lib/Others/SavePopupIcon.svelte';
    import SaveConflictDialog from './lib/Others/SaveConflictDialog.svelte';
    import Botpreset from './lib/Setting/botpreset.svelte';
    import QuickModelPresetPicker from './lib/UI/QuickModelPresetPicker.svelte';
    import RequestPreviewModal from './lib/Others/RequestPreviewModal.svelte';
    import ModelProfileBrowser from './lib/Setting/modelProfileBrowser.svelte';
    import Themepreset from './lib/Setting/themepreset.svelte';
    import ListedPersona from './lib/Setting/listedPersona.svelte';
    import ListedHypaV3Preset from './lib/Setting/listedHypaV3Preset.svelte';
    import { checkCharOrder } from './ts/globalApi.svelte';
    import HypaV3Modal from './lib/Others/HypaV3Modal.svelte';
    import HypaV3Progress from './lib/Others/HypaV3Progress.svelte';
    import PopupEditor from './lib/Others/PopupEditor.svelte';
    import UpdatePopup from './lib/Others/UpdatePopup.svelte';
    import BootBackupPrompt from './lib/Others/BootBackupPrompt.svelte';
    import PluginMemoryPrompt from './lib/Others/PluginMemoryPrompt.svelte';
    import PopupList from './lib/UI/PopupList.svelte';
    import LoadingOverlay from './lib/Others/LoadingOverlay.svelte';
    import Toaster from './lib/UI/components/Toaster.svelte';
    import RequestStatusToaster from './lib/UI/components/RequestStatusToaster.svelte';
    import { onDestroy } from 'svelte'
    import type { Attachment } from 'svelte/attachments'
    import { createKeepAliveAudio } from './ts/keepAliveAudio'
    import { PRODUCT_NAME } from './ts/branding'
    import { ensureBookmarkCatalog } from './ts/bookmarks/bookmarkService.svelte'
    import { installKeiClipboard, refreshKeiClipboard } from './ts/clipboard/keiClipboard.svelte'
    import { mdViewport } from './ts/gui/breakpoints'
    import { requestDialogCloseAction } from './ts/gui/escapeKey'
    import { initializePwaInstall } from './ts/pwaInstall.svelte'
    import { installFilePickerContextMenu, serverDriveAvailable, serverDriveFileRequest } from './ts/serverDriveFilePicker.svelte'

    let gridOpen = $state(false)
    let driveOpen = $state(false)
    let keepAliveAudio = $state.raw<HTMLAudioElement | null>(null)

    $effect(() => {
        if (!DBState.db.keepSessionAlive) keepAliveAudio?.pause()
    })

    onDestroy(() => {
        if (!keepAliveAudio) return
        keepAliveAudio.pause()
        URL.revokeObjectURL(keepAliveAudio.src)
    })

    $effect(() => initializePwaInstall())
    $effect(() => installFilePickerContextMenu())
    $effect(() => installKeiClipboard())

    function openCharacterGrid() {
        gridOpen = true
        if (DynamicGUI.current) uiState.sideBarOpen = false
    }

    function closeCharacterGrid() {
        gridOpen = false
    }

    function openServerDrive() {
        if (!serverDriveAvailable) return
        driveOpen = true
        if (DynamicGUI.current) uiState.sideBarOpen = false
    }

    function handleDialogKeydown(event: KeyboardEvent) {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        if (!requestDialogCloseAction(event.currentTarget as HTMLElement)) return
        event.preventDefault()
        event.stopPropagation()
    }

    const focusOverlay: Attachment<HTMLElement> = (node) => {
        let active = true
        queueMicrotask(() => {
            if (active) node.focus({ preventScroll: true })
        })
        return () => {
            active = false
        }
    }

    $effect(() => {
        if (uiState.loaded) {
            void ensureBookmarkCatalog().catch(error => {
                console.error('[bookmarks] Initial catalog load failed', error)
            })
            void refreshKeiClipboard().catch(error => {
                console.error('[kei-clipboard] Initial load failed', error)
            })
        }
    })

    $effect(() => {
        if (!DynamicGUI.current || !uiState.settingsOpen) return
        uiState.sideBarClosing = false
        uiState.sideBarOpen = false
    })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="flex bg-lightbg w-full h-full max-w-100vw text-maintext" ondragover={(e) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'link'
}} ondrop={async (e) => {
    e.preventDefault()
    if (e.dataTransfer.types.includes('application/x-risu-internal')) {
        return
    }
    const file = e.dataTransfer.files[0]
    if (file) {
        const name = file.name.toLowerCase()

        if (name.endsWith('.risup')) {
            const data = new Uint8Array(await file.arrayBuffer())
            await importPreset({ name: file.name, data })
            notifySuccess(language.successImport)
        } else if (name.endsWith('.risum')) {
            const data = new Uint8Array(await file.arrayBuffer())
            const module = await readModule(Buffer.from(data))
            const db = getDatabase()
            db.modules.push(module)
            notifySuccess(language.successImport)
        } else {
            await importCharacterProcess({
                name: file.name,
                data: file
            })
            checkCharOrder()
        }
    }
}} onclick={() => {
    if (!DBState.db.keepSessionAlive) return
    keepAliveAudio ??= createKeepAliveAudio()
    if (!keepAliveAudio.paused) return
    void keepAliveAudio.play().catch(() => {})
    if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: PRODUCT_NAME })
    }
}}>
    {#if !uiState.loaded}
        <div class="w-full h-full flex justify-center items-center text-maintext text-xl bg-lightbg flex-col">
            <div class="flex flex-row items-center">
                <svg class="animate-spin -ml-1 mr-3 h-5 w-5 text-maintext" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                </svg>
                <span>Loading...</span>
            </div>

            <span class="text-sm mt-2 text-subtext">{LoadingStatusState.text}</span>
        </div>
    {:else}
        <div
            class="risu-local-stack relative flex h-full w-full min-w-0"
            inert={uiState.settingsOpen || (DynamicGUI.current && gridOpen)}
            aria-hidden={uiState.settingsOpen || (DynamicGUI.current && gridOpen)}
        >
            {#if !DynamicGUI.current}
                <Sidebar
                    openGrid={openCharacterGrid}
                    openDrive={openServerDrive}
                    onNavigate={closeCharacterGrid}
                    hidden={!uiState.sideBarOpen}
                />
            {/if}
            <ChatScreen />
        </div>

        {#if gridOpen && !uiState.settingsOpen}
            {#if !mdViewport.current}
                <div
                    class="risu-layer-local-focus fixed inset-0 h-dvh w-full min-w-0 overflow-hidden bg-lightbg outline-none"
                    tabindex="-1"
                    {@attach focusOverlay}
                    onkeydown={handleDialogKeydown}
                    role="dialog"
                    aria-modal="true"
                    aria-label={language.characterList}
                >
                    <GridChars endGrid={closeCharacterGrid} />
                </div>
            {:else}
                <Dialog
                    bind:open={gridOpen}
                    size="xl"
                    closable={false}
                    ariaLabel={language.characterList}
                    contentClass="h-[90dvh] overflow-hidden bg-lightbg p-0 gap-0"
                    bodyClass="flex min-h-0 grow overflow-hidden"
                >
                    <GridChars endGrid={closeCharacterGrid} />
                </Dialog>
            {/if}
        {/if}

        {#if uiState.settingsOpen}
            <div
                class="risu-layer-local-focus fixed inset-0 h-dvh w-full overflow-hidden bg-lightbg outline-none"
                tabindex="-1"
                {@attach focusOverlay}
                onkeydown={handleDialogKeydown}
                role="dialog"
                aria-modal="true"
                aria-label={language.settings}
            >
                <Settings />
            </div>
        {/if}

        {#if DynamicGUI.current}
            <div
                class="risu-layer-local-focus inset-0 h-dvh w-full flex-row items-center"
                class:fixed={uiState.sideBarOpen}
                class:flex={uiState.sideBarOpen}
                class:hidden={!uiState.sideBarOpen}
            >
                <Sidebar
                    openGrid={openCharacterGrid}
                    openDrive={openServerDrive}
                    onNavigate={closeCharacterGrid}
                    hidden={false}
                />
            </div>
        {/if}
    {/if}
    <FolderSettingsDialog />
    <SaveConflictDialog />
    <AlertComp />
    {#if $showRealmInfoStore}
        <RealmPopUp bind:openedData={$showRealmInfoStore} />
    {/if}
    {#if overlayState.presetListOpen}
        <Botpreset bind:open={overlayState.presetListOpen} />
    {/if}
    {#if overlayState.modelPresetListOpen}
        <QuickModelPresetPicker bind:open={overlayState.modelPresetListOpen} />
    {/if}
    {#if overlayState.requestPreviewOpen}
        <RequestPreviewModal bind:open={overlayState.requestPreviewOpen} />
    {/if}
    {#if overlayState.modelProfileBrowserOpen}
        <ModelProfileBrowser bind:open={overlayState.modelProfileBrowserOpen} />
    {/if}
    {#if overlayState.themePresetListOpen}
        <Themepreset bind:open={overlayState.themePresetListOpen} />
    {/if}
    {#if overlayState.personaListOpen}
        <ListedPersona
            bind:open={overlayState.personaListOpen}
            onOpenChange={(open) => { if (!open) overlayState.personaSelectCallback = null }}
            onSelect={overlayState.personaSelectCallback}
        />
    {/if}
    {#if overlayState.hypaV3PresetListOpen}
        <ListedHypaV3Preset bind:open={overlayState.hypaV3PresetListOpen} />
    {/if}
    {#if uiState.loaded}
        <KeiClipboardPicker />
    {/if}
    {#if overlayState.bookmarkListOpen}
        <BookmarkList />
    {/if}
    {#if driveOpen}
        <ServerDrive bind:open={driveOpen} />
    {/if}
    {#if serverDriveFileRequest.current}
        {#key serverDriveFileRequest.current}
            <ServerDrive pick={serverDriveFileRequest.current} />
        {/key}
    {/if}
    <!-- Keep the modal mounted while a chat is selected so work/results survive closing it. -->
    {#if selIdState.selId >= 0 && DBState.db.characters[selIdState.selId]?.chats?.[getChatPage(DBState.db.characters[selIdState.selId])]}
        {#key `${selIdState.selId}:${getChatPage(DBState.db.characters[selIdState.selId])}:${DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].id ?? ''}`}
            <HypaV3Modal />
        {/key}
    {/if}
    <SavePopupIconComp />
    {#if overlayState.hypaV3Progress.open}
        <HypaV3Progress />
    {/if}
    <LoadingOverlay />
    <UpdatePopup />
    <BootBackupPrompt />
    <PluginMemoryPrompt />
    {#if popupStore.children}
        <PopupList />
    {/if}
    {#if popUpEditorStore.open}
        <PopupEditor />
    {/if}
    <Toaster />
    <RequestStatusToaster />
</main>
