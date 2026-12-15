<script lang="ts">
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { untrack } from 'svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'

    import { DBState, uiState, overlayState, selIdState, showPopupEditor } from 'src/ts/stores.svelte'
    import Input from '../UI/components/Input.svelte'
    import NumberInput from '../UI/components/NumberInput.svelte'
    import { alertConfirm } from 'src/ts/alert.svelte'
    import Accordion from '../UI/components/Accordion.svelte'
    import Button from '../UI/components/Button.svelte'
    import IconButton from '../UI/components/IconButton.svelte'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import ActionBar from '../UI/components/ActionBar.svelte'
    import { getChatToken, tokenize } from 'src/ts/tokenizer'
    import { tokenizePreset } from 'src/ts/process/prompt'

    import { language } from 'src/lang'
    import SettingsList from '../UI/components/SettingsList.svelte'
    import Textarea from '../UI/components/Textarea.svelte'
    import {
        ArrowDownIcon,
        ArrowUpIcon,
        BookOpenIcon,
        ChevronRightIcon,
        FileSearchIcon,
        UploadIcon,
        PlusIcon,
        TrashIcon,
    } from '@lucide/svelte'
    import { selectSingleImportFile } from 'src/ts/util'
    import { chatProcessState } from 'src/ts/process/index.svelte'
    import { sendChatBatch } from 'src/ts/process/chatBatch'
    import { loadLoreBookV3Prompt } from 'src/ts/process/lorebook.svelte'
    import { risuChatParser } from 'src/ts/process/scripts'

    const variableInputClass = 'box-border h-6 min-h-6 min-w-0 max-w-full w-full py-0'
    // A single-line input lays out its whole value, so large JSON state freezes the panel.
    const INLINE_VARIABLE_MAX_LENGTH = 256
    let autopilotOpen = $state(false)
    // Closed accordions still mount their bodies, so heavy sections render only while open.
    let variablesOpen = $state(false)
    let tokensOpen = $state(false)
    const currentCharacter = $derived(DBState.db.characters[selIdState.selId])
    const currentChat = $derived(currentCharacter.chats[getChatPage(currentCharacter)])
    const variableKeys = $derived(Object.keys(currentChat.scriptstate ?? {}))
    // Untrack chat fields so edits don't restart token counting while the panel is open.
    const tokenCounts = $derived.by(() => {
        if (!tokensOpen) return null
        const character = currentCharacter
        const chat = currentChat
        return untrack(() => {
            // Each count starts with a long synchronous CBS/lorebook pass, so run them one at a time after a paint.
            let previous: Promise<unknown> = Promise.resolve()
            const queue = <T,>(run: () => Promise<T>): Promise<T> => {
                const result = previous
                    .catch(() => {})
                    .then(() => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0))))
                    .then(run)
                previous = result
                return result
            }
            const template = DBState.db.promptTemplate
            const counts = [
                {
                    label: language.devToolTokens.characterProfile,
                    count: queue(() => tokenize(risuChatParser(character.desc, { chara: character }))),
                },
                {
                    label: language.devToolTokens.activeLorebook,
                    count: queue(async () => {
                        const result = await loadLoreBookV3Prompt({
                            character,
                            chat,
                            includeModuleLorebooks: false,
                            updateActivationState: false,
                        })
                        return result.actives.reduce((sum, lore) => sum + lore.tokens, 0)
                    }),
                },
                { label: language.devToolTokens.currentChat, count: queue(() => getChatToken(chat)) },
            ]
            if (template)
                counts.push({
                    label: language.devToolTokens.promptTemplate,
                    count: queue(() => tokenizePreset(template)),
                })
            return counts
        })
    })

    function openVariableEditor(key: string) {
        const chat = currentChat
        const value = chat.scriptstate[key] as string
        showPopupEditor({
            value,
            title: key,
            mode: 'plain',
            formatJson: /^\s*[[{]/.test(value),
            onCommit: nextValue => {
                chat.scriptstate[key] = nextValue
            },
        })
    }

    function moveAutopilotItem(index: number, offset: -1 | 1) {
        const target = index + offset
        if (target < 0 || target >= uiState.devToolAutopilot.length) return
        const next = [...uiState.devToolAutopilot]
        const current = next[index]
        next[index] = next[target]
        next[target] = current
        uiState.devToolAutopilot = next
    }

    function removeAutopilotItem(index: number) {
        uiState.devToolAutopilot = uiState.devToolAutopilot.filter((_, itemIndex) => itemIndex !== index)
    }

    async function importAutopilot() {
        const selected = await selectSingleImportFile()
        if (!selected) return

        const file = new TextDecoder().decode(selected.data)
        if (selected.name.endsWith('.json')) {
            const parsed = JSON.parse(file)
            if (Array.isArray(parsed)) {
                uiState.devToolAutopilot = parsed.filter((item): item is string => typeof item === 'string')
            }
        } else if (selected.name.endsWith('.csv')) {
            uiState.devToolAutopilot = file
                .split('\n')
                .map(item => item.replace(/\r/g, '').replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r'))
        } else if (selected.name.endsWith('.txt')) {
            uiState.devToolAutopilot = file.split('\n')
        }
    }
</script>

{#snippet tokenRow(label: string, value: string)}
    <SettingsList variant="row" size="compact">
        <span class="min-w-0 flex-1 truncate text-base">{label}</span>
        <span class="shrink-0 text-sm leading-5 text-subtext tabular-nums">{value}</span>
    </SettingsList>
{/snippet}

<div class="w-full min-w-0 shrink-0">
    <Accordion name={language.chatVariables} bind:open={variablesOpen}>
        {#if variablesOpen}
            <SettingsList spacing="none">
                {#each variableKeys as key (key)}
                    {@const value = currentChat.scriptstate[key]}
                    <SettingsList
                        variant="row"
                        size="compact"
                        layout="grid"
                        className="grid-cols-[minmax(0,1fr)_minmax(0,1fr)_1.5rem] gap-1 px-0"
                    >
                        <span class="min-w-0 truncate pl-1 text-sm">{key}</span>
                        <div class="min-w-0 flex-1">
                            {#if typeof value === 'object'}
                                <div class="text-center text-sm text-subtext">Object</div>
                            {:else if typeof value === 'string' && value.length > INLINE_VARIABLE_MAX_LENGTH}
                                <button
                                    type="button"
                                    class="risu-field-border block h-6 w-full min-w-0 truncate rounded-md px-2.5 text-left text-sm text-subtext"
                                    onclick={() => openVariableEditor(key)}
                                >
                                    {value.slice(0, INLINE_VARIABLE_MAX_LENGTH)}
                                </button>
                            {:else if typeof value === 'string'}
                                <Input
                                    size="sm"
                                    className={variableInputClass}
                                    bind:value={currentChat.scriptstate[key] as string}
                                />
                            {:else if typeof value === 'number'}
                                <NumberInput
                                    size="sm"
                                    className={variableInputClass}
                                    bind:value={currentChat.scriptstate[key] as number}
                                />
                            {/if}
                        </div>
                        <button
                            type="button"
                            class="relative flex size-6 shrink-0 items-center justify-center text-subtext transition-colors after:absolute after:-inset-1 risu-interactive-danger"
                            aria-label={language.delete}
                            title={language.delete}
                            onclick={async () => {
                                const chat = currentChat
                                if (!(await alertConfirm(language.deleteConfirm(key)))) return
                                delete chat.scriptstate[key]
                            }}
                        >
                            <TrashIcon size={16} />
                        </button>
                    </SettingsList>
                {:else}
                    <EmptyState title={language.chatVariablesEmpty} description="" layout="inline" />
                {/each}
            </SettingsList>
        {/if}
    </Accordion>

    <Accordion class="mt-2" name={language.tokens} bind:open={tokensOpen}>
        {#if tokenCounts}
            <SettingsList spacing="none">
                {#each tokenCounts as { label, count } (label)}
                    {#await count}
                        {@render tokenRow(label, language.devToolTokens.loading)}
                    {:then token}
                        {@render tokenRow(label, `${token} ${language.tokens}`)}
                    {/await}
                {/each}
            </SettingsList>
            <span class="mt-2 block pl-1 text-xs leading-4 text-subtext">{language.devToolTokens.estimateNotice}</span>
        {/if}
    </Accordion>

    <Accordion class="mt-2" name={language.autopilot} bind:open={autopilotOpen}>
        {#if uiState.devToolAutopilot.length === 0}
            <EmptyState title={language.autopilotScheduleEmpty} description="" layout="inline" />
        {/if}
        {#each uiState.devToolAutopilot as _, i}
            <div class="mt-2 flex items-center gap-1">
                <div class="min-w-0 flex-1">
                    <Textarea bind:value={uiState.devToolAutopilot[i]} commitMode="input" placeholder="..." fullwidth />
                </div>
                <IconButtonGroup size="sm" direction="vertical">
                    <IconButton disabled={i === 0} aria-label="Move up" onclick={() => moveAutopilotItem(i, -1)}>
                        <ArrowUpIcon />
                    </IconButton>
                    <IconButton
                        disabled={i === uiState.devToolAutopilot.length - 1}
                        aria-label="Move down"
                        onclick={() => moveAutopilotItem(i, 1)}
                    >
                        <ArrowDownIcon />
                    </IconButton>
                    <IconButton tone="destructive" aria-label={language.delete} onclick={() => removeAutopilotItem(i)}>
                        <TrashIcon />
                    </IconButton>
                </IconButtonGroup>
            </div>
        {/each}
    </Accordion>
    {#if autopilotOpen}
        <ActionBar mode="footer" className="justify-between">
            <IconButtonGroup>
                <IconButton
                    aria-label={language.add}
                    title={language.add}
                    onclick={() => {
                        uiState.devToolAutopilot = [...uiState.devToolAutopilot, '']
                    }}
                >
                    <PlusIcon />
                </IconButton>
                <IconButton
                    aria-label={language.import}
                    title={language.import}
                    onclick={importAutopilot}
                    data-file-picker
                >
                    <UploadIcon />
                </IconButton>
            </IconButtonGroup>
            <Button
                variant="outline"
                size="sm"
                disabled={uiState.devToolAutopilot.length === 0 || chatProcessState.busy}
                onclick={() => sendChatBatch(uiState.devToolAutopilot)}
            >
                {language.run}
            </Button>
        </ActionBar>
    {/if}

    <Accordion class="mt-2" name={language.preview}>
        <SettingsList spacing="none">
            <SettingsList variant="row" className="px-0">
                <Button
                    variant="ghost"
                    className="w-full justify-start px-1"
                    onclick={() => (overlayState.requestPreviewOpen = true)}
                >
                    <FileSearchIcon class="text-subtext" />
                    <span class="min-w-0 flex-1 truncate text-left">{language.devToolPreview.request}</span>
                    <ChevronRightIcon class="text-subtext" />
                </Button>
            </SettingsList>
            <SettingsList variant="row" className="px-0">
                <Button
                    variant="ghost"
                    className="w-full justify-start px-1"
                    onclick={() => (overlayState.activeLorebookOpen = true)}
                >
                    <BookOpenIcon class="text-subtext" />
                    <span class="min-w-0 flex-1 truncate text-left">{language.devToolPreview.active}</span>
                    <ChevronRightIcon class="text-subtext" />
                </Button>
            </SettingsList>
        </SettingsList>
    </Accordion>
</div>
