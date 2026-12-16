<script lang="ts">
    import { getAbortSignal } from 'svelte'
    import { XIcon } from '@lucide/svelte'
    import { getDatabase, type PromptDiffPrefs } from '../../ts/storage/database.svelte'
    import { comparePromptCards, type PromptCard, type CardDiffResult } from 'src/ts/gui/promptDiff'
    import PromptDiffView from './PromptDiffView.svelte'
    import { promptItemKind, promptItemName, promptRoleLabel } from 'src/ts/process/promptLabels'
    import Checkbox from '../UI/components/Checkbox.svelte'
    import ChoiceGroup from '../UI/components/ChoiceGroup.svelte'
    import Slider from '../UI/components/Slider.svelte'
    import Dialog from '../UI/components/Dialog.svelte'
    import IconButton from '../UI/components/IconButton.svelte'
    import { language } from 'src/lang'

    interface Props {
        firstPresetIndex: number
        secondPresetIndex: number
        onClose?: () => void
    }
    let { firstPresetIndex, secondPresetIndex, onClose = () => {} }: Props = $props()

    const saved = getDatabase().promptDiffPrefs
    const prefs = $state<PromptDiffPrefs>({
        diffStyle: saved?.diffStyle ?? 'line',
        formatStyle: saved?.formatStyle ?? 'raw',
        viewStyle: saved?.viewStyle ?? 'unified',
        isGrouped: saved?.isGrouped ?? true,
        showOnlyChanges: saved?.showOnlyChanges ?? false,
        contextRadius: saved?.contextRadius ?? 3,
    })
    let result = $state.raw<CardDiffResult | null>(null)

    function handleClose() {
        getDatabase().promptDiffPrefs = $state.snapshot(prefs)
        onClose()
    }

    const diffOptions = [
        { value: 'line', label: language.promptDiff.line },
        { value: 'intraline', label: language.promptDiff.character },
    ]

    const formatOptions = [
        { value: 'raw', label: language.promptDiff.fullPrompt },
        { value: 'card', label: language.promptDiff.byBlock },
    ]

    const viewOptions = [
        { value: 'unified', label: language.promptDiff.defaultView },
        { value: 'split', label: language.promptDiff.splitView },
    ]

    const firstCards = $derived(getPromptCards(firstPresetIndex))
    const secondCards = $derived(getPromptCards(secondPresetIndex))

    $effect(() => {
        if (prefs.diffStyle !== 'line') prefs.isGrouped = false
    })

    $effect(() => {
        const signal = getAbortSignal()
        void comparePromptCards(firstCards, secondCards, prefs.diffStyle, signal).then(next => {
            if (!signal.aborted) result = next
        })
    })

    function getPromptCards(id: number): PromptCard[] {
        const preset = getDatabase().botPresets[id]
        const sendChatAsSystem = !!preset.promptSettings?.sendChatAsSystem

        return (preset.promptTemplate ?? []).map((item): PromptCard => {
            const card = (
                body: string | null | undefined,
                ...details: (string | null | false | undefined)[]
            ): PromptCard => ({
                type: item.type,
                name: promptItemName(item),
                header: [promptItemKind(item), ...details].filter(Boolean).join(' · '),
                body: body || null,
            })

            switch (item.type) {
                case 'plain':
                case 'jailbreak':
                    return card(item.text, promptRoleLabel(item.role))
                case 'chatML':
                    return card(item.text)
                case 'postEverything':
                    return card(item.innerFormat)
                case 'persona':
                case 'description':
                case 'lorebook':
                case 'memory':
                case 'authornote':
                    return card(item.innerFormat, item.role && promptRoleLabel(item.role))
                case 'chat':
                    return card(
                        `${item.rangeStart} - ${item.rangeEnd}`,
                        sendChatAsSystem && item.chatAsOriginalOnSystem && language.chatAsOriginalOnSystem,
                    )
                case 'cache':
                    return card(null, `${language.depth} ${item.depth}`, promptRoleLabel(item.role))
            }
        })
    }
</script>

<Dialog
    open={true}
    size="xl"
    closable={false}
    dismissible={false}
    contentClass="gap-0 p-0"
    bodyClass="min-h-0 flex flex-col"
    ariaLabel={language.promptDiff.title}
>
    <div class="flex items-center gap-3 px-4 py-3 border-b border-darkborderc">
        <div class="flex min-w-0 flex-1 flex-nowrap items-center gap-4 overflow-x-auto">
            <div class="flex shrink-0 items-center gap-2">
                <span class="text-xs text-subtext">{language.promptDiff.viewMode}</span>
                <div class="flex items-center gap-1">
                    <ChoiceGroup variant="pill" name="diffStyle" bind:value={prefs.diffStyle} options={diffOptions} />
                    <ChoiceGroup
                        variant="pill"
                        name="formatStyle"
                        bind:value={prefs.formatStyle}
                        options={formatOptions}
                    />
                    <ChoiceGroup variant="pill" name="viewStyle" bind:value={prefs.viewStyle} options={viewOptions} />
                </div>
            </div>
            <Checkbox
                bind:check={prefs.isGrouped}
                disabled={prefs.diffStyle !== 'line' || prefs.viewStyle === 'split'}
                margin={false}
                grayText
                className="shrink-0 whitespace-nowrap text-xs"
                name={language.promptDiff.groupChanges}
            />
            <Checkbox
                bind:check={prefs.showOnlyChanges}
                margin={false}
                grayText
                className="shrink-0 whitespace-nowrap text-xs"
                name={language.promptDiff.onlyChanges}
            />
            {#if prefs.showOnlyChanges}
                <div class="flex shrink-0 items-center gap-2">
                    <span class="text-xs text-subtext">{language.promptDiff.context}</span>
                    <Slider
                        className="w-28"
                        min={0}
                        max={5}
                        step={1}
                        bind:value={prefs.contextRadius}
                        format={value => String(value)}
                        inputWidth="w-4"
                    />
                </div>
            {/if}
        </div>

        <IconButton onclick={handleClose} title={language.close} aria-label={language.close}>
            <XIcon size={20} />
        </IconButton>
    </div>

    <div class="min-h-0 overflow-y-auto p-4">
        {#if result}
            <PromptDiffView {result} {prefs} />
        {:else}
            <div class="text-subtext text-sm">{language.promptDiff.calculating}</div>
        {/if}
    </div>
</Dialog>
