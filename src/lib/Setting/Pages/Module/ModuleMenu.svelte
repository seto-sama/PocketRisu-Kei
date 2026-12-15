<script lang="ts">
    import { SvelteSet } from 'svelte/reactivity'
    import { jsonObjectBlob } from 'src/ts/jsonExport'
    import { Buffer } from 'buffer'
    import type { Snippet } from 'svelte'
    import { language } from 'src/lang'
    import Input from '../../../UI/components/Input.svelte'
    import type { loreBook } from 'src/ts/storage/database.svelte'
    import LoreBookList from 'src/lib/SideBars/LoreBook/LoreBookList.svelte'
    import { type CCLorebook, convertExternalLorebook } from 'src/ts/process/lorebook.svelte'
    import type { RisuModule } from 'src/ts/process/modules'
    import { DownloadIcon, FolderPlusIcon, UploadIcon, PlusIcon } from '@lucide/svelte'
    import RegexList from 'src/lib/SideBars/Scripts/RegexList.svelte'
    import TriggerList from 'src/lib/SideBars/Scripts/TriggerList.svelte'
    import Switch from '../../../UI/components/Switch.svelte'
    import Help from 'src/lib/Others/Help.svelte'
    import Textarea from '../../../UI/components/Textarea.svelte'
    import { downloadFile } from 'src/ts/globalApi.svelte'
    import { alertError, notifySuccess } from 'src/ts/alert.svelte'
    import { exportRegex, importRegex } from 'src/ts/process/scripts'
    import { selectMultipleImportFiles } from 'src/ts/util'
    import IconButton from '../../../UI/components/IconButton.svelte'
    import ActionBar from '../../../UI/components/ActionBar.svelte'
    import IconButtonGroup from '../../../UI/components/IconButtonGroup.svelte'
    import AdditionalAssetsEditor from 'src/lib/UI/AdditionalAssetsEditor.svelte'
    import SettingTabs from '../../../UI/components/SettingTabs.svelte'
    import SettingsList from '../../../UI/components/SettingsList.svelte'
    import { createEntityId } from 'src/ts/id'
    import { createDefaultV2Triggers } from 'src/lib/SideBars/Scripts/triggerScriptMode'
    import RemoveAllButton from '../../../UI/components/RemoveAllButton.svelte'

    let submenu = $state(0)
    const openedLoreRefs = new SvelteSet<loreBook>()
    interface Props {
        currentModule: RisuModule
        control?: Snippet
    }

    let { currentModule = $bindable(), control }: Props = $props()

    // Tab selection creates each collection before its tab renders.
    function addLorebook() {
        currentModule.lorebook!.push({
            key: '',
            comment: `New Lore`,
            content: '',
            mode: 'normal',
            insertorder: 100,
            alwaysActive: false,
            secondkey: '',
            selective: false,
        })
    }

    function addLorebookFolder() {
        currentModule.lorebook!.push({
            key: '\uf000folder:' + createEntityId(),
            comment: `New Folder`,
            content: '',
            mode: 'folder',
            insertorder: 100,
            alwaysActive: false,
            secondkey: '',
            selective: false,
        })
    }

    async function exportLoreBook() {
        try {
            const lore = currentModule.lorebook
            const blob = jsonObjectBlob({
                type: 'risu',
                ver: 1,
                data: lore,
            })

            await downloadFile(`lorebook_export.json`, blob)

            notifySuccess(language.browserDownloadStarted)
        } catch (error) {
            alertError(`${error}`)
        }
    }

    async function importLoreBook() {
        const lore = currentModule.lorebook!
        const lorebook = await selectMultipleImportFiles()
        if (!lorebook) {
            return
        }
        try {
            for (const f of lorebook) {
                const importedlore = JSON.parse(Buffer.from(f.data).toString('utf-8'))
                if (importedlore.type === 'risu' && importedlore.data) {
                    const datas: loreBook[] = importedlore.data
                    for (const data of datas) {
                        lore.push(data)
                    }
                } else if (importedlore.entries) {
                    const entries: { [key: string]: CCLorebook } = importedlore.entries
                    lore.push(...convertExternalLorebook(entries))
                }
            }
        } catch (error) {
            alertError(`${error}`)
        }
    }

    function addRegex() {
        currentModule.regex!.push({
            comment: '',
            in: '',
            out: '',
            type: 'editinput',
        })
    }

    function selectSubmenu(value: number) {
        submenu = value
        if (value === 1) currentModule.lorebook ??= []
        if (value === 2) currentModule.regex ??= []
        if (value === 3) currentModule.trigger ??= createDefaultV2Triggers()
        if (value === 4) currentModule.assets ??= []
    }
</script>

<SettingTabs
    tabs={[
        { label: language.basicInfo, value: 0 },
        { label: language.loreBook, value: 1, description: language.help.lorebook },
        { label: language.moduleRegexLabel, value: 2 },
        { label: language.moduleTriggerLuaLabel, value: 3 },
        { label: language.additionalAssets, value: 4, description: language.help.additionalAssets },
    ]}
    bind:selected={() => submenu, selectSubmenu}
    {control}
/>

{#if submenu === 0}
    <span class="mt-2 text-maintext flex min-h-7 items-center">{language.name}<Help key="moduleName" /></span>
    <Input commitMode="blur" bind:value={currentModule.name} className="mt-2 mb-4" />
    <span class="text-maintext flex min-h-7 items-center">{language.description}<Help key="moduleDescription" /></span>
    <Input commitMode="blur" bind:value={currentModule.description} className="mt-2 mb-4" />
    <span class="text-maintext flex min-h-7 items-center">{language.namespace}<Help key="namespace" /></span>
    <Input commitMode="blur" bind:value={currentModule.namespace} className="mt-2 mb-4" />
    <span class="text-maintext flex min-h-7 items-center">
        {language.customPromptTemplateToggle}<Help key="customPromptTemplateToggle" />
    </span>
    <Textarea commitMode="debounce" margin="both" bind:value={currentModule.customModuleToggle} />
    <SettingsList spacing="none">
        <SettingsList variant="row">
            <span class="min-w-0 text-maintext">
                {language.hideChatIcon}<Help key="hideChatIcon" name={language.hideChatIcon} />
            </span>
            <Switch bind:checked={currentModule.hideIcon} />
        </SettingsList>
        <SettingsList variant="row">
            <span class="min-w-0 text-maintext">
                {language.lowLevelAccess}<Help key="lowLevelAccess" name={language.lowLevelAccess} />
            </span>
            <Switch bind:checked={currentModule.lowLevelAccess} />
        </SettingsList>
    </SettingsList>
{/if}
{#if submenu === 1 && currentModule.lorebook}
    <div class="mt-2">
        <LoreBookList externalLoreBooks={currentModule.lorebook} moduleMode openedRefs={openedLoreRefs} />
    </div>
    <ActionBar mode="footer">
        <IconButtonGroup>
            <IconButton
                onclick={() => {
                    addLorebook()
                }}
            >
                <PlusIcon />
            </IconButton>
            <IconButton
                onclick={() => {
                    exportLoreBook()
                }}
            >
                <DownloadIcon />
            </IconButton>
            <IconButton
                onclick={() => {
                    importLoreBook()
                }}
                data-file-picker
            >
                <UploadIcon />
            </IconButton>
        </IconButtonGroup>
        <IconButtonGroup className="ml-auto">
            <IconButton
                title={language.newFolder}
                aria-label={language.newFolder}
                onclick={() => {
                    addLorebookFolder()
                }}
            >
                <FolderPlusIcon />
            </IconButton>
            <RemoveAllButton
                value={currentModule.lorebook}
                target={`${language.module.singular} ${language.loreBook}`}
                className=""
                onRemove={() => {
                    currentModule.lorebook.splice(0)
                    openedLoreRefs.clear()
                }}
            />
        </IconButtonGroup>
    </ActionBar>
{/if}

{#if submenu === 2 && currentModule.regex}
    <span class="mt-2 text-maintext flex min-h-7 items-center">
        {language.backgroundHTML}<Help key="backgroundHTML" />
    </span>
    <Textarea commitMode="debounce" margin="both" bind:value={currentModule.backgroundEmbedding} />

    <div class="mt-2 text-maintext">
        <span class="flex min-h-7 items-center">{language.regexScript}<Help key="regexScript" /></span>
        <RegexList bind:value={currentModule.regex} actionIconSize="default" />
        <ActionBar mode="footer">
            <IconButtonGroup>
                <IconButton
                    onclick={() => {
                        addRegex()
                    }}
                >
                    <PlusIcon />
                </IconButton>
                <IconButton
                    onclick={() => {
                        exportRegex(currentModule.regex)
                    }}
                >
                    <DownloadIcon />
                </IconButton>
                <IconButton
                    data-file-picker
                    onclick={async () => {
                        currentModule.regex = await importRegex(currentModule.regex)
                    }}
                >
                    <UploadIcon />
                </IconButton>
            </IconButtonGroup>
            <RemoveAllButton
                value={currentModule.regex}
                target={`${language.module.singular} ${language.regexScript}`}
            />
        </ActionBar>
    </div>
{/if}

{#if submenu === 4 && currentModule.assets}
    <AdditionalAssetsEditor
        assets={currentModule.assets}
        onChange={assets => {
            currentModule.assets = assets
        }}
    />
{/if}

{#if submenu === 3 && currentModule.trigger}
    <TriggerList bind:value={currentModule.trigger} lowLevelAble={currentModule.lowLevelAccess}>
        {#snippet header()}
            <span class="text-maintext flex min-h-7 items-center">
                {language.triggerScript}<Help key="triggerScript" />
            </span>
        {/snippet}
    </TriggerList>
{/if}
