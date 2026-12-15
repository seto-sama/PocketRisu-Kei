<script lang="ts">
    import { getChatBoundPromptPreset } from 'src/ts/chatBindingState'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'

    import { DBState, selIdState, overlayState } from 'src/ts/stores.svelte'
    import { language } from 'src/lang'
    import { changeToPreset } from 'src/ts/storage/database.svelte'
    import { PinIcon, PinOffIcon, SlidersHorizontalIcon } from '@lucide/svelte'
    import Button from '../UI/components/Button.svelte'
    import Tooltip from '../UI/components/Tooltip.svelte'
    import { helpTooltipClass } from '../Others/Help.svelte'
    import { parseMarkdownSafe } from 'src/ts/parser/htmlSanitize'
    import { bindPromptPresetToCurrentChat } from 'src/ts/chatBindings'

    let currentChat = $derived(
        DBState.db.characters[selIdState.selId]?.chats?.[getChatPage(DBState.db.characters[selIdState.selId])],
    )

    let globalPromptParamsOn = $derived(DBState.db.modelPresetPromptParamsFirst === true)
    let promptParamsOn = $derived(globalPromptParamsOn || currentChat?.usePromptPresetParams === true)

    let boundPreset = $derived(getChatBoundPromptPreset(DBState.db, currentChat))
    let isPresetBound = $derived(boundPreset !== null)
    let displayPreset = $derived(
        isPresetBound
            ? boundPreset
            : DBState.db.botPresets.find(preset => preset.id === DBState.db.activePromptPresetId),
    )

    // Keep the active prompt preset aligned with this chat's binding.
    $effect(() => {
        if (boundPreset && DBState.db.activePromptPresetId !== boundPreset.id) {
            changeToPreset(boundPreset.id)
        }
    })

    function handlePresetBindClick() {
        overlayState.presetSelectCallback = bindPromptPresetToCurrentChat
        overlayState.presetListOpen = true
    }
</script>

<div class="text-[11px] text-subtext mt-4 px-1">{language.promptBindingLabel}</div>
<div class="flex gap-1 mt-1 items-stretch">
    <Button
        className={`flex-1 min-w-0 justify-start ${
            isPresetBound ? 'border-selected text-maintext' : 'text-subtext opacity-75 risu-interactive-reveal'
        }`}
        onclick={handlePresetBindClick}
    >
        {#if isPresetBound}
            <PinIcon class="shrink-0" />
        {:else}
            <PinOffIcon class="shrink-0" />
        {/if}
        <span class="truncate">{displayPreset?.name ?? language.none}</span>
    </Button>
    <Tooltip className={helpTooltipClass}>
        {#snippet trigger(props)}
            <!-- aria-disabled instead of disabled so the help tooltip still opens while the global setting forces this on -->
            <Button
                {...props}
                size="icon"
                variant={promptParamsOn ? 'primary' : 'default'}
                className={`shrink-0 ${globalPromptParamsOn ? 'opacity-60 cursor-not-allowed' : ''}`}
                aria-label={language.promptPresetParamsUse}
                aria-pressed={promptParamsOn}
                aria-disabled={globalPromptParamsOn}
                onclick={() => {
                    if (currentChat && !globalPromptParamsOn) currentChat.usePromptPresetParams = !promptParamsOn
                }}
            >
                <SlidersHorizontalIcon />
            </Button>
        {/snippet}
        <div class="mb-1 font-semibold">{language.promptPresetParamsUse}</div>
        <div class="risu-rich-text">{@html parseMarkdownSafe(language.help.promptPresetParams)}</div>
    </Tooltip>
</div>
