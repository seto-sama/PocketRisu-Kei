<script lang="ts">
    import EmptyState from "src/lib/UI/components/EmptyState.svelte";
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte';

    import { language } from "../../lang";
    import { type character, getCurrentCharacter } from "../../ts/storage/database.svelte";
    import { convertCharacterToModule } from "src/ts/interchangeability";
    import { alertConfirm, notifySuccess } from "src/ts/alert.svelte";
    import { requestImmediateSave } from "src/ts/globalApi.svelte";
    import { DBState, uiState, selIdState } from 'src/ts/stores.svelte';
    import { PlusIcon, TrashIcon, DownloadIcon, UploadIcon, ArrowUpIcon, ArrowDownIcon, TriangleAlertIcon } from '@lucide/svelte'
    import { getCharImage, selectCharImg, removeChar, changeCharImage } from "../../ts/characters";
    import LoreBook from "./LoreBook/LoreBookSetting.svelte";
    import { getAuthorNoteDefaultText } from "../../ts/util";
    import Help from "../Others/Help.svelte";
    import { exportChar } from "src/ts/characterCards";
    import Input from "../UI/components/Input.svelte";
    import Textarea from "../UI/components/Textarea.svelte";
    import Button from "../UI/components/Button.svelte";
    import Select from "../UI/components/Select.svelte";
    import SelectOption from "../UI/components/SelectOption.svelte";
    import RegexList from "./Scripts/RegexList.svelte";
    import TriggerList from "./Scripts/TriggerList.svelte";
    import OnboardingEditor from "./OnboardingEditor.svelte";
    import Checkbox from "../UI/components/Checkbox.svelte";
    import MultiLangInput from "../UI/components/MultiLangInput.svelte";
    import { exportCharacterPackage, importPackageToCharacter } from "src/ts/characterPackage";
    import { exportRegex, importRegex } from "src/ts/process/scripts";
    import Accordion from "../UI/components/Accordion.svelte";
    import SettingsList from "../UI/components/SettingsList.svelte";
    import Switch from "../UI/components/Switch.svelte";
    import IconButton from "../UI/components/IconButton.svelte";
    import IconButtonGroup from "../UI/components/IconButtonGroup.svelte";
    import ActionBar from "../UI/components/ActionBar.svelte";
    import AdditionalAssetsEditor from "../UI/AdditionalAssetsEditor.svelte";
    import { renderPrebuiltAssetCommand } from "src/ts/assetPromptList";
    import TokenCount from "../UI/components/TokenCount.svelte";
    import ChoiceGroup from "../UI/components/ChoiceGroup.svelte";
    import AvatarFallback from "../UI/AvatarFallback.svelte";
    import TTSPresetBinding from "../UI/TTSPresetBinding.svelte";

    let pkgIncludeCharacter = $state(true)
    let pkgIncludeChats = $state(true)
    let pkgIncludePersona = $state(true)
    let pkgIncludeInlays = $state(false)
    let addingCreatorNotesLang = $state(false)
    let viewSubMenu = $state('icon')

    const licensed = $derived((DBState.db.characters[selIdState.selId].type === 'character') ? (DBState.db.characters[selIdState.selId] as character).license : '')

    // Private characters only expose the first tab; resetting from the template would mutate state mid-render.
    $effect(() => {
        if (licensed === 'private' && uiState.charConfigSubMenu !== 0) uiState.charConfigSubMenu = 0
    })

    function moveAlternateGreetingUp(index: number) {
        if(index === 0) return
        if(DBState.db.characters[selIdState.selId].type === 'character'){
            let alternateGreetings = DBState.db.characters[selIdState.selId].alternateGreetings
            let temp = alternateGreetings[index]
            alternateGreetings[index] = alternateGreetings[index - 1]
            alternateGreetings[index - 1] = temp
            DBState.db.characters[selIdState.selId].alternateGreetings = alternateGreetings
        }
    }

    function moveAlternateGreetingDown(index: number) {
        if(index === DBState.db.characters[selIdState.selId].alternateGreetings.length - 1) return
        if(DBState.db.characters[selIdState.selId].type === 'character'){
            let alternateGreetings = DBState.db.characters[selIdState.selId].alternateGreetings
            let temp = alternateGreetings[index]
            alternateGreetings[index] = alternateGreetings[index + 1]
            alternateGreetings[index + 1] = temp
            DBState.db.characters[selIdState.selId].alternateGreetings = alternateGreetings
        }
    }

</script>

{#snippet legacySettingsHelp()}
    <Help key="legacySettings" name={language.legacySettings} />
{/snippet}

{#if uiState.charConfigSubMenu === 0}
    {#if licensed !== 'private'}
        <span class="text-maintext">{language.characterName}</span>
        <Input className="mt-2 mb-4" autocomplete="off" placeholder={language.characterName} bind:value={DBState.db.characters[selIdState.selId].name} />
        <span class="text-maintext">{language.nickname}<Help key="nickname" /></span>
        <Input className="mt-2 mb-4" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].nickname}/>
        <span class="text-maintext">{language.description}<Help key="charDesc"/></span>
        <Textarea margin="both" autocomplete="off" bind:value={(DBState.db.characters[selIdState.selId] as character).desc}></Textarea>
        <TokenCount value={(DBState.db.characters[selIdState.selId] as character).desc} className="mb-4" />
    {/if}
    <span class="text-maintext">{language.authorNote}<Help key="chatNote"/></span>
    <Textarea
        margin="both"
        autocomplete="off"
        bind:value={DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].note}
        placeholder={getAuthorNoteDefaultText()}
    />
    <TokenCount value={DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].note} className="mb-4" />
    {#if licensed !== 'private'}
        <span class="text-maintext">{language.firstMessage}<Help key="charFirstMessage"/></span>
        <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].firstMessage}></Textarea>
        <TokenCount value={DBState.db.characters[selIdState.selId].firstMessage} className="mb-4" />

        <div class="flex w-full items-center justify-between text-maintext">
            <span>{language.altGreet}</span>
            <button class="risu-interactive-accent" onclick={() => {
                if(DBState.db.characters[selIdState.selId].type === 'character'){
                    let alternateGreetings = DBState.db.characters[selIdState.selId].alternateGreetings
                    alternateGreetings.push('')
                    DBState.db.characters[selIdState.selId].alternateGreetings = alternateGreetings
                }
            }}>
                <PlusIcon size={18} />
            </button>
        </div>
        {#if DBState.db.characters[selIdState.selId].alternateGreetings.length === 0}
            <EmptyState title={language.noAlternateGreetings} description="" layout="section" density="compact" size="sm" />
        {/if}
        {#each DBState.db.characters[selIdState.selId].alternateGreetings as greeting, i}
            <div class="mt-2">
                <div class="flex items-center gap-1">
                    <div class="min-w-0 flex-1">
                        <Textarea bind:value={DBState.db.characters[selIdState.selId].alternateGreetings[i]} popupTitle={`${language.altGreet} ${i + 1}`} placeholder="..." fullwidth />
                    </div>
                    <div class="flex flex-col items-center text-subtext">
                        <button class="p-1 risu-interactive-accent disabled:opacity-30" onclick={() => moveAlternateGreetingUp(i)} disabled={i === 0}>
                            <ArrowUpIcon size={16} />
                        </button>
                        <button class="p-1 risu-interactive-accent disabled:opacity-30" onclick={() => moveAlternateGreetingDown(i)} disabled={i === DBState.db.characters[selIdState.selId].alternateGreetings.length - 1}>
                            <ArrowDownIcon size={16} />
                        </button>
                        <button class="p-1 risu-interactive-danger" onclick={() => {
                            if(DBState.db.characters[selIdState.selId].type === 'character'){
                                DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].fmIndex = -1
                                let alternateGreetings = DBState.db.characters[selIdState.selId].alternateGreetings
                                alternateGreetings.splice(i, 1)
                                DBState.db.characters[selIdState.selId].alternateGreetings = alternateGreetings
                            }
                        }}>
                            <TrashIcon size={16} />
                        </button>
                    </div>
                </div>
                <TokenCount value={DBState.db.characters[selIdState.selId].alternateGreetings[i]} />
            </div>
        {/each}
    {/if}
    <div class="mt-6">
        <Button
            variant="destructive"
            className="w-full"
            onclick={() => removeChar(selIdState.selId, DBState.db.characters[selIdState.selId].name)}
        >
            <TrashIcon />
            <span>{language.removeCharacter}</span>
        </Button>
    </div>
{:else if licensed === 'private'}
    <span>You are not allowed</span>
{:else if uiState.charConfigSubMenu === 1}
    <div class="w-full shrink-0">
    <ChoiceGroup
        variant="pill"
        size="md"
        name="characterDisplaySubmenu"
        bind:value={viewSubMenu}
        options={[
            { value: 'icon', label: language.charIcon },
            { value: 'assets', label: language.additionalAssets },
            { value: 'settings', label: language.settings },
        ]}
        activeColor="selected"
        fullWidth
        divided
        className="mb-4"
    />

    {#if viewSubMenu === 'icon'}
            <div class="mt-2 grid grid-cols-3 gap-2">
                {#if DBState.db.characters[selIdState.selId].image !== '' && DBState.db.characters[selIdState.selId].image}
                    {#await getCharImage(DBState.db.characters[selIdState.selId].image, 'css')}
                        <div
                            class="relative group w-full rounded-md shadow-lg bg-button border border-lightborderc {(DBState.db.characters[selIdState.selId] as character).largePortrait ? 'aspect-[9/16]' : 'aspect-square'}"
                        ></div>
                    {:then im}
                        <div
                            class="relative group w-full rounded-md shadow-lg bg-button border border-lightborderc {(DBState.db.characters[selIdState.selId] as character).largePortrait ? 'aspect-[9/16]' : 'aspect-square'}"
                            style={im}
                        >
                            {#if !im}
                                <AvatarFallback className="absolute inset-0 rounded-md" iconClass="h-2/5 w-2/5" />
                            {/if}
                            <button
                                class="absolute right-2 bottom-2 z-10 w-6 h-6 rounded bg-danger/30 hover:bg-danger/70 flex items-center justify-center text-themewhite opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
                                onclick={() => {
                                    DBState.db.characters[selIdState.selId].image = ''
                                    if((DBState.db.characters[selIdState.selId] as character).ccAssets && (DBState.db.characters[selIdState.selId] as character).ccAssets.length > 0){
                                        changeCharImage(selIdState.selId, 0)
                                    }
                                }}
                                title={language.remove}
                                aria-label={language.remove}
                            >
                                <TrashIcon size={12} />
                            </button>
                        </div>
                    {/await}
                {:else}
                    <AvatarFallback
                        className="w-full rounded-md shadow-lg border border-lightborderc {(DBState.db.characters[selIdState.selId] as character).largePortrait ? 'aspect-[9/16]' : 'aspect-square'}"
                        iconClass="h-2/5 w-2/5"
                    />
                {/if}
                {#if (DBState.db.characters[selIdState.selId] as character).ccAssets}
                    {#each (DBState.db.characters[selIdState.selId] as character).ccAssets as assets, i}
                        {#await getCharImage(assets.uri, 'css')}
                            <div
                                class="w-full rounded-md shadow-lg bg-button {(DBState.db.characters[selIdState.selId] as character).largePortrait ? 'aspect-[9/16]' : 'aspect-square'}"
                            ></div>
                        {:then im}
                            <div
                                class="relative group w-full rounded-md shadow-lg bg-button cursor-pointer {(DBState.db.characters[selIdState.selId] as character).largePortrait ? 'aspect-[9/16]' : 'aspect-square'}"
                                style={im}
                                role="button"
                                tabindex="0"
                                onclick={() => changeCharImage(selIdState.selId, i)}
                                onkeydown={(event) => {
                                    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
                                    event.preventDefault()
                                    changeCharImage(selIdState.selId, i)
                                }}
                            >
                                {#if !im}
                                    <AvatarFallback className="absolute inset-0 rounded-md" iconClass="h-2/5 w-2/5" />
                                {/if}
                                <button
                                    class="absolute right-2 bottom-2 z-10 w-6 h-6 rounded bg-danger/30 hover:bg-danger/70 flex items-center justify-center text-themewhite opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
                                    onclick={(event) => {
                                        event.stopPropagation()
                                        const char = DBState.db.characters[selIdState.selId] as character
                                        char.ccAssets.splice(i, 1)
                                    }}
                                    title={language.remove}
                                    aria-label={language.remove}
                                >
                                    <TrashIcon size={12} />
                                </button>
                            </div>
                        {/await}
                    {/each}
                {/if}
                <button
                    class="w-full rounded-md cursor-pointer border-darkborderc border border-dashed flex justify-center items-center text-subtext opacity-75 risu-interactive-surface risu-interactive-reveal transition-[background-color,opacity] {(DBState.db.characters[selIdState.selId] as character).largePortrait ? 'aspect-[9/16]' : 'aspect-square'}"
                    onclick={async () => {await selectCharImg(selIdState.selId);}}
                    data-file-picker
                >
                    <PlusIcon />
                </button>
            </div>

        {#if DBState.db.characters[selIdState.selId].image !== ''}
            <SettingsList spacing="none" className="mt-4">
                <SettingsList variant="row">
                    <span class="min-w-0 text-maintext">{language.largePortrait}</span>
                    <Switch bind:checked={(DBState.db.characters[selIdState.selId] as character).largePortrait}/>
                </SettingsList>
            </SettingsList>
        {/if}


    {:else if viewSubMenu === 'assets'}
            <AdditionalAssetsEditor
                assets={(DBState.db.characters[selIdState.selId] as character).additionalAssets ?? []}
                onChange={(assets) => {
                    (DBState.db.characters[selIdState.selId] as character).additionalAssets = assets
                }}
                onDelete={() => {
                    const char = DBState.db.characters[selIdState.selId] as character
                    char.chats[getChatPage(char)].fmIndex = -1
                }}
                showExclusionToggle={!!DBState.db.characters[selIdState.selId].prebuiltAssetCommand}
                excludedPaths={DBState.db.characters[selIdState.selId].prebuiltAssetExclude ?? []}
                onExcludedPathsChange={(paths) => {
                    DBState.db.characters[selIdState.selId].prebuiltAssetExclude = paths
                }}
            />
    {:else if viewSubMenu === 'settings'}
        <span class="text-maintext">{language.replaceGlobalNote}<Help key="replaceGlobalNote"/></span>
        <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].replaceGlobalNote}></Textarea>

        {#if DBState.db.characters[selIdState.selId].prebuiltAssetCommand}
            <span class="mt-4 block text-maintext">{language.assetPrompt}<Help key="assetPrompt"/></span>
            <Textarea margin="both" readonly value={renderPrebuiltAssetCommand(DBState.db.characters[selIdState.selId] as character)}></Textarea>
        {/if}

        <SettingsList spacing="none" className="mb-2">
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">
                    {language.insertAssetPrompt}<Help key="insertAssetPrompt" name={language.insertAssetPrompt}/>
                </span>
                <Switch bind:checked={DBState.db.characters[selIdState.selId].prebuiltAssetCommand}/>
            </SettingsList>
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">
                    {language.assetStyle}<Help key="assetStyle" name={language.assetStyle}/>
                </span>
                <Select size="sm" className="w-32" bind:value={DBState.db.characters[selIdState.selId].prebuiltAssetStyle}>
                    <SelectOption value="">{language.static}</SelectOption>
                    <SelectOption value="dynamic">{language.dynamic}</SelectOption>
                </Select>
            </SettingsList>
        </SettingsList>
    {/if}
    </div>
{:else if uiState.charConfigSubMenu === 3}
    <LoreBook />
{:else if uiState.charConfigSubMenu === 4}
    {#if DBState.db.characters[selIdState.selId].type === 'character'}
        <span class="block text-maintext">{language.backgroundHTML}<Help key="backgroundHTML" /></span>
        <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].backgroundHTML}></Textarea>

        <div class="mt-2 text-maintext">
            <span>{language.regexScript}<Help key="regexScript"/></span>
            <RegexList bind:value={DBState.db.characters[selIdState.selId].customscript} actionIconSize="default" />
            <ActionBar mode="footer">
                <IconButtonGroup>
                    <IconButton onclick={() => {
                        if(DBState.db.characters[selIdState.selId].type === 'character'){
                            let script = DBState.db.characters[selIdState.selId].customscript
                            script.push({
                            comment: "",
                            in: "",
                            out: "",
                            type: "editinput"
                            })
                            DBState.db.characters[selIdState.selId].customscript = script
                        }
                    }}><PlusIcon /></IconButton>
                    <IconButton onclick={() => {
                        exportRegex(DBState.db.characters[selIdState.selId].customscript)
                    }}><DownloadIcon /></IconButton>
                    <IconButton data-file-picker onclick={async () => {
                        DBState.db.characters[selIdState.selId].customscript = await importRegex(DBState.db.characters[selIdState.selId].customscript)
                    }}><UploadIcon /></IconButton>
                </IconButtonGroup>
            </ActionBar>
        </div>

        <TriggerList bind:value={(DBState.db.characters[selIdState.selId] as character).triggerscript} lowLevelAble={DBState.db.characters[selIdState.selId].lowLevelAccess}>
            {#snippet header()}
                <span class="text-maintext">{language.triggerScript}<Help key="triggerScript"/></span>
            {/snippet}
        </TriggerList>

        <OnboardingEditor character={DBState.db.characters[selIdState.selId] as character} />
    {/if}
{:else if uiState.charConfigSubMenu === 6}
    {const licenseRestricted =
        $derived(DBState.db.characters[selIdState.selId].license === 'CC BY-NC-SA 4.0'
        || DBState.db.characters[selIdState.selId].license === 'CC BY-SA 4.0'
        || DBState.db.characters[selIdState.selId].license === 'CC BY-ND 4.0'
        || DBState.db.characters[selIdState.selId].license === 'CC BY-NC-ND 4.0')
    }

    <span class="text-maintext">{language.creator}</span>
    <Input className="mt-2 mb-4" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].additionalData.creator} />

    <span class="text-maintext">{language.CharVersion}</span>
    <Input className="mt-2 mb-4" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].additionalData.character_version}/>

    <div class="flex w-full items-center justify-between text-maintext">
        <span>{language.creatorNotes}<Help key="creatorQuotes"/></span>
        <button class="risu-interactive-accent" aria-label={language.add} title={language.add} onclick={() => {
            addingCreatorNotesLang = !addingCreatorNotesLang
        }}>
            <PlusIcon size={18} />
        </button>
    </div>
    <MultiLangInput bind:value={DBState.db.characters[selIdState.selId].creatorNotes} bind:addingLang={addingCreatorNotesLang} className="my-2" onInput={() => {
        DBState.db.characters[selIdState.selId].removedQuotes = false
    }}></MultiLangInput>

    {#if licenseRestricted}
        <div class="mt-6 mb-2 flex items-center gap-2 text-sm text-danger">
            <TriangleAlertIcon size={16} class="shrink-0" />
            <span>{language.characterPackageLicenseWarning} ({DBState.db.characters[selIdState.selId].license})</span>
        </div>
    {/if}

    {#if !licenseRestricted}
        <Button onclick={async () => {
            const res = await exportChar(selIdState.selId)
        }} className="mt-6">{language.exportCharacter}</Button>
    {/if}

    <Button className="mt-2" onclick={async () => {
        const char = getCurrentCharacter()
        if (!await alertConfirm(language.convertCharacterToModuleConfirm.replace('{}', char.name))) return
        const m = convertCharacterToModule(char)
        DBState.db.modules.push(m)
        void requestImmediateSave()
        notifySuccess(language.successfullyConverted)
    }}>{language.convertToModule}</Button>

    {#if DBState.db.characters[selIdState.selId].type === 'character'}
        {const char = $derived(DBState.db.characters[selIdState.selId] as character)}
        <div class="mt-6 border-t border-darkborderc pt-4">
            <h3 class="text-lg font-bold mb-3">{language.characterPackage}</h3>
            {#key selIdState.selId}
                <div class="flex items-center justify-between py-1">
                    <Checkbox check={licenseRestricted ? false : pkgIncludeCharacter} name={language.characterPackageCharacter + ' (charx)'} margin={false}
                        onChange={(v) => { pkgIncludeCharacter = v }}
                        className={licenseRestricted ? "opacity-50 pointer-events-none" : ""} />
                    <span class="text-subtext text-sm ml-2 truncate shrink-0">{char.name}</span>
                </div>
                <div class="flex items-center justify-between py-1">
                    <Checkbox bind:check={pkgIncludeChats} name={language.characterPackageChats + ' (json)'} margin={false} />
                    <span class="text-subtext text-sm ml-2 shrink-0">{char.chats.length}{language.characterPackageChatCount}</span>
                </div>
                <div class="flex items-center py-1">
                    <Checkbox bind:check={pkgIncludePersona} name={language.characterPackagePersona} margin={false} />
                </div>
                <div class="flex items-center py-1">
                    <Checkbox bind:check={pkgIncludeInlays} name={language.characterPackageInlays} margin={false} />
                </div>
            {/key}
            <Button className="mt-2 w-full" onclick={async () => {
                await exportCharacterPackage(selIdState.selId, {
                    includeCharacter: licenseRestricted ? false : pkgIncludeCharacter,
                    includeChats: pkgIncludeChats,
                    includePersona: pkgIncludePersona,
                    includeInlays: pkgIncludeInlays
                })
            }}>{language.characterPackageExport}</Button>
            <Button className="mt-2 w-full" data-file-picker onclick={async () => {
                await importPackageToCharacter(selIdState.selId)
            }}>{language.characterPackageImportToChar}</Button>
        </div>
    {/if}

{:else if uiState.charConfigSubMenu === 2}
        <span class="text-maintext">{language.translatorNote}<Help key="translatorNote" /></span>
        <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].translatorNote}></Textarea>

        <span class="text-maintext mt-2">{language.customPromptTemplateToggle}<Help key="customPromptTemplateToggle" /></span>
        <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].customModuleToggle}></Textarea>

        <span class="text-maintext mt-2">{language.defaultVariables}<Help key="defaultVariables" /></span>
        <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].defaultVariables}></Textarea>

        {#if DBState.db.characters[selIdState.selId].type === 'character'}
            <div class="mt-4">
                <span class="mb-1 block text-xs text-subtext">{language.ttsPresetBinding}</span>
                <TTSPresetBinding bind:value={(DBState.db.characters[selIdState.selId] as character).ttsPresetId}/>
            </div>
        {/if}

        <SettingsList spacing="none" className="mt-4">
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">{language.utilityBot}<Help key="utilityBot" name={language.utilityBot}/></span>
                <Switch bind:checked={DBState.db.characters[selIdState.selId].utilityBot}/>
            </SettingsList>
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">{language.lowLevelAccess}<Help key="lowLevelAccess" name={language.lowLevelAccess}/></span>
                <Switch bind:checked={DBState.db.characters[selIdState.selId].lowLevelAccess}/>
            </SettingsList>
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">{language.hideChatIcon}</span>
                <Switch bind:checked={DBState.db.characters[selIdState.selId].hideChatIcon}/>
            </SettingsList>
            <SettingsList variant="row">
                <span class="min-w-0 text-maintext">{language.escapeOutput}</span>
                <Switch bind:checked={(DBState.db.characters[selIdState.selId] as character).escapeOutput}/>
            </SettingsList>
        </SettingsList>

        <div class="mt-4 w-full shrink-0">
        <Accordion name={language.legacySettings} extras={legacySettingsHelp}>
            <div class="flex flex-col">
            <span class="mt-2 block text-maintext">{language.systemPrompt}<Help key="systemPrompt"/></span>
            <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].systemPrompt}></Textarea>

            <span class="mt-2 block text-maintext">{language.additionalText}<Help key="additionalText" /></span>
            <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].additionalText}></Textarea>

            <span class="mt-2 block text-maintext">{language.personality}<Help key="personality" unrecommended/></span>
            <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].personality}></Textarea>

            <span class="mt-2 block text-maintext">{language.scenario}<Help key="scenario" unrecommended/></span>
            <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].scenario}></Textarea>

            <span class="mt-2 block text-maintext">{language.exampleMessage}<Help key="exampleMessage"/></span>
            <Textarea margin="both" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].exampleMessage}></Textarea>

            <span class="mt-2 block text-maintext">{language.depthPrompt}</span>
            <Textarea className="mt-2" autocomplete="off" bind:value={DBState.db.characters[selIdState.selId].depth_prompt.prompt}/>
            </div>
        </Accordion>
        </div>

{/if}
