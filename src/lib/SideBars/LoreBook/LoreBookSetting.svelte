<script lang="ts">
    import { DBState, selIdState } from 'src/ts/stores.svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'

    import { language } from '../../../lang'
    import { DownloadIcon, UploadIcon, PlusIcon, SunIcon, LinkIcon, FolderPlusIcon } from '@lucide/svelte'
    import { addLorebook, addLorebookFolder, exportLoreBook, importLoreBook } from '../../../ts/process/lorebook.svelte'
    import NumberInput from '../../UI/components/NumberInput.svelte'
    import SettingsList from '../../UI/components/SettingsList.svelte'
    import Switch from '../../UI/components/Switch.svelte'
    import LoreBookList from './LoreBookList.svelte'
    import Help from 'src/lib/Others/Help.svelte'
    import IconButton from '../../UI/components/IconButton.svelte'
    import ActionBar from '../../UI/components/ActionBar.svelte'
    import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
    import ChoiceGroup from '../../UI/components/ChoiceGroup.svelte'
    import RemoveAllButton from '../../UI/components/RemoveAllButton.svelte'
    import type { loreBook } from 'src/ts/storage/database.svelte'
    import { deactivateLorebookEntries } from 'src/ts/lorebookLocalActivation'

    let submenu = $state('character')
    let loreSubmenu = $derived(submenu === 'character' ? 0 : 1)
    let openedRefs = $state(new Set<loreBook>())
    const currentChat = $derived(
        DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])],
    )

    const currentLore = $derived.by(() => {
        const character = DBState.db.characters[selIdState.selId]
        const lore =
            submenu === 'character'
                ? character?.globalLore
                : submenu === 'chat'
                  ? character?.chats[getChatPage(character)]?.localLore
                  : []
        return lore ?? []
    })
    const currentLoreEntries = $derived(currentLore.filter(book => book.mode !== 'folder'))
    const allLoreAlwaysActive = $derived(
        currentLoreEntries.length > 0 && currentLoreEntries.every(book => book.alwaysActive),
    )
    const bulkToggleLabel = $derived(
        `${submenu === 'character' ? language.character : language.Chat}: ${language.bulkEnabling}`,
    )

    function toggleCurrentLoreAlwaysActive() {
        const nextActive = !allLoreAlwaysActive
        currentLoreEntries.forEach(book => {
            book.alwaysActive = nextActive
        })
    }

    function removeCurrentLore() {
        if (submenu === 'character') deactivateLorebookEntries(currentLore, currentChat.localLore)
        currentLore.splice(0)
        openedRefs = new Set()
    }

    function setUseGlobalSettings(useGlobal: boolean) {
        if (useGlobal) {
            DBState.db.characters[selIdState.selId].loreSettings = undefined
            return
        }

        DBState.db.characters[selIdState.selId].loreSettings = {
            tokenBudget: DBState.db.loreBookToken,
            scanDepth: DBState.db.loreBookDepth,
            recursiveScanning: false,
            fullWordMatching: false,
        }
    }
</script>

<div class="w-full shrink-0">
    <ChoiceGroup
        variant="pill"
        size="md"
        name="lorebookSubmenu"
        bind:value={submenu}
        options={[
            {
                value: 'character',
                label: language.character,
                description: `${language.help.lorebook.trim()}\n${language.globalLoreInfo}`,
            },
            {
                value: 'chat',
                label: language.Chat,
                description: `${language.help.lorebook.trim()}\n${language.localLoreInfo}`,
            },
            { value: 'settings', label: language.settings },
        ]}
        activeColor="selected"
        fullWidth
        divided
        className="mb-4 shrink-0"
    />
    {#if submenu !== 'settings'}
        <LoreBookList submenu={loreSubmenu} bind:openedRefs />
    {:else}
        <SettingsList spacing="none">
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">{language.useGlobalSettings}</span>
                <Switch
                    checked={!DBState.db.characters[selIdState.selId].loreSettings}
                    onCheckedChange={setUseGlobalSettings}
                />
            </SettingsList>
            {#if DBState.db.characters[selIdState.selId].loreSettings}
                <SettingsList variant="row">
                    <span class="min-w-0 text-maintext">{language.recursiveScanning}</span>
                    <Switch bind:checked={DBState.db.characters[selIdState.selId].loreSettings.recursiveScanning} />
                </SettingsList>
                <SettingsList variant="row">
                    <span class="min-w-0 text-maintext">{language.fullWordMatching}</span>
                    <Switch bind:checked={DBState.db.characters[selIdState.selId].loreSettings.fullWordMatching} />
                </SettingsList>
                <SettingsList variant="row">
                    <span class="min-w-0 text-maintext">{language.loreBookDepth}</span>
                    <NumberInput
                        size="sm"
                        className="w-24"
                        min={0}
                        max={20}
                        bind:value={DBState.db.characters[selIdState.selId].loreSettings.scanDepth}
                    />
                </SettingsList>
                <SettingsList variant="row">
                    <span class="min-w-0 text-maintext">{language.loreBookToken}</span>
                    <NumberInput
                        size="sm"
                        className="w-24"
                        min={0}
                        max={4096}
                        bind:value={DBState.db.characters[selIdState.selId].loreSettings.tokenBudget}
                    />
                </SettingsList>
            {/if}
        </SettingsList>
    {/if}
    {#if submenu !== 'settings'}
        <ActionBar mode="footer">
            <IconButtonGroup>
                <IconButton
                    onclick={() => {
                        addLorebook(loreSubmenu)
                    }}
                >
                    <PlusIcon />
                </IconButton>
                <IconButton
                    onclick={() => {
                        exportLoreBook(submenu === 'character' ? 'global' : 'local')
                    }}
                >
                    <DownloadIcon />
                </IconButton>
                <IconButton
                    data-file-picker
                    onclick={() => {
                        importLoreBook(submenu === 'character' ? 'global' : 'local')
                    }}
                >
                    <UploadIcon />
                </IconButton>
            </IconButtonGroup>
            <IconButtonGroup className="ml-auto">
                {#if DBState.db.bulkEnabling}
                    <IconButton
                        title={bulkToggleLabel}
                        aria-label={bulkToggleLabel}
                        aria-pressed={allLoreAlwaysActive}
                        disabled={currentLoreEntries.length === 0}
                        onclick={toggleCurrentLoreAlwaysActive}
                    >
                        {#if allLoreAlwaysActive}
                            <SunIcon />
                        {:else}
                            <LinkIcon />
                        {/if}
                    </IconButton>
                {/if}
                <IconButton
                    title={language.newFolder}
                    aria-label={language.newFolder}
                    onclick={() => {
                        addLorebookFolder(loreSubmenu)
                    }}
                >
                    <FolderPlusIcon />
                </IconButton>
                <RemoveAllButton
                    value={currentLore}
                    target={`${submenu === 'character' ? language.character : language.Chat} ${language.loreBook}`}
                    undoLists={[currentLore, currentChat.localLore]}
                    onRemove={removeCurrentLore}
                    className=""
                />
            </IconButtonGroup>
        </ActionBar>
    {/if}
</div>
