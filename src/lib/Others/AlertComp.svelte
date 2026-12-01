<script lang="ts">
    
    import { DBState, selIdState, overlayState } from 'src/ts/stores.svelte';
    import { ParseMarkdown } from '../../ts/parser/parser';
    import { ChevronRightIcon } from '@lucide/svelte';
    import { isCharacterHasAssets } from 'src/ts/characterCards';
    import Input from '../UI/components/Input.svelte';
    import Button from '../UI/components/Button.svelte';
    import Dialog from '../UI/components/Dialog.svelte';
    import ConfirmationDialogs from './ConfirmationDialogs.svelte';
    import ProgressDialog from '../UI/components/ProgressDialog.svelte';
    import { XIcon, CopyIcon, CheckIcon } from "@lucide/svelte";
    import Select from "../UI/components/Select.svelte";
    import SelectOption from "../UI/components/SelectOption.svelte";
    import { language } from 'src/lang';
    import Switch from "../UI/components/Switch.svelte";
    import { getActiveBotPreset, pocketKeiVer } from "src/ts/storage/database.svelte";
    import Textarea from "../UI/components/Textarea.svelte";
    import ModuleChatMenu from "../Setting/Pages/Module/ModuleChatMenu.svelte";
    import IconButton from "../UI/components/IconButton.svelte";
    import TogglePresetList from "../UI/TogglePresetList.svelte";
    import { alertClear, alertState, notifyError, setAlert } from "src/ts/alert.svelte";
    import { writeSystemClipboard } from 'src/ts/clipboard/keiClipboard.svelte';
    import { translateStackTrace } from "../../ts/sourcemap";
    import { getDetailedOSLabel, getFallbackOSLabel, getRisuEnvironmentLabel } from "src/ts/platform";
    import { PRODUCT_NAME } from "src/ts/branding";
    import RequestDiagnosticsModal from "./RequestDiagnosticsModal.svelte";
    import { overlayLayer } from 'src/ts/gui/overlayStack';

    let showDetails = $state(false);
    let translatedStackTrace = $state('');
    let stackTraceTranslationFailed = $state(false);
    let isTranslating = $state(false);
    let osLabel = $state(getFallbackOSLabel());
    const displayedStackTrace = $derived(translatedStackTrace || alertState.current.stackTrace || '');
    const risuEnvironment = getRisuEnvironmentLabel();
    const userAgent = typeof navigator === "undefined" ? "Unknown" : navigator.userAgent || "Unknown";
    const stackTraceCodeBlock = $derived.by(() => {
        const lines = [
            `${PRODUCT_NAME} v${pocketKeiVer}`,
            `OS: ${osLabel}`,
            `User-Agent: ${userAgent}`,
            `Risu environment: ${risuEnvironment}`,
        ]

        if (stackTraceTranslationFailed) {
            lines.push(language.stackTraceTranslationFailed)
        } else if (isTranslating) {
            lines.push(language.translating)
        }

        if (displayedStackTrace) {
            lines.push('', displayedStackTrace)
        }

        return lines.join('\n')
    });

    let input = $state('')
    let cardExportType = $state('realm')
    let cardExportType2 = $state('')
    let copiedKey: string | null = $state(null)
    let suppressInputFocusRestore = false

    function submitAlertInput(restoreFocus = true) {
        suppressInputFocusRestore = !restoreFocus
        setAlert({ type: 'none', msg: input })
    }

    function cancelCardExport() {
        setAlert({
            type: 'none',
            msg: JSON.stringify({
                type: 'cancel',
                type2: cardExportType2,
            }),
        })
    }

    async function copyToClipboard(text: string, key: string) {
        try {
            await writeSystemClipboard(text)
        } catch (error) {
            notifyError(error)
            return
        }
        copiedKey = key
        setTimeout(() => {
            if (copiedKey === key) copiedKey = null
        }, 1500)
    }
    $effect.pre(() => {
        showDetails = false;
        translatedStackTrace = '';
        stackTraceTranslationFailed = false;
        isTranslating = false;
        if(alertState.current.type !== 'input'){
            input = ''
        } else {
            input = alertState.current.defaultValue ?? ''
        }
        if(alertState.current.type !== 'cardexport'){
            cardExportType = ''
            cardExportType2 = ''
        }
    });

    $effect(() => {
        if (alertState.current.type === 'error' && alertState.current.stackTrace && !translatedStackTrace && !stackTraceTranslationFailed && !isTranslating) {
            void loadTranslatedTrace();
        }
    });

    $effect(() => {
        void loadDetailedOSLabel();
    });

    async function loadDetailedOSLabel() {
        try {
            osLabel = await getDetailedOSLabel();
        } catch (error) {
            console.warn("Failed to load detailed OS information:", error);
        }
    }

    async function loadTranslatedTrace() {
        if (isTranslating || translatedStackTrace || stackTraceTranslationFailed || !alertState.current.stackTrace) return;
        isTranslating = true;
        try {
            const result = await translateStackTrace(alertState.current.stackTrace);
            if (result.didTranslate) {
                translatedStackTrace = result.stackTrace;
            } else {
                stackTraceTranslationFailed = true;
            }
        } catch (e) {
            console.error("Failed to translate stack trace:", e);
            stackTraceTranslationFailed = true;
        } finally {
            isTranslating = false;
        }
    }

</script>

<RequestDiagnosticsModal
    open={alertState.current.type === 'requestdata'}
    info={alertState.generationInfo}
    onOpenChange={(open) => {
        if (!open && alertState.current.type === 'requestdata') {
            alertClear()
        }
    }}
/>

{#if alertState.current.type === 'cardexport'}
    <div {@attach overlayLayer} class="risu-modal-backdrop risu-layer-overlay flex flex-col items-center justify-center" role="button" tabindex="0" onclick={cancelCardExport}>
        <div class="bg-darkbg rounded-md p-4 max-w-full flex flex-col w-2xl" role="button" tabindex="0" onclick={(e) => {
            e.stopPropagation()
        }}>
            <h1 class="font-bold text-2xl w-full">
                <span>
                    {language.shareExport}
                </span>
                <IconButton size="lg" className="float-right" onclick={cancelCardExport}>
                    <XIcon />
                </IconButton>
            </h1>
            <span class="text-maintext mt-4">{language.type}</span>
            {#if cardExportType === ''}
                {#if alertState.current.submsg === 'preset'}
                    {const activePromptPreset = $derived(getActiveBotPreset())}
                    {#if cardExportType2 === 'preset' && (activePromptPreset?.image || (activePromptPreset?.regex?.length ?? 0) > 0)}
                        <span class="text-danger text-sm">Use RisuRealm to share the preset. Preset with image or regexes cannot be exported for now.</span>
                    {/if}
                {:else if alertState.current.submsg !== 'module'}
                    <span class="text-subtext text-sm">{language.ccv3Desc}</span>
                    {#if cardExportType2 !== 'charx' && cardExportType2 !== 'charxJpeg' && isCharacterHasAssets(DBState.db.characters[selIdState.selId])}
                        <span class="text-danger text-sm">{language.notCharxWarn}</span>
                    {/if}
                {/if}
            {:else if cardExportType === 'json'}
                <span class="text-subtext text-sm">{language.jsonDesc}</span>
            {:else if cardExportType === 'ccv2'}
                <span class="text-subtext text-sm">{language.ccv2Desc}</span>
                <span class="text-danger text-sm">{language.v2Warning}</span>
            {/if}
            <div class="flex items-center flex-wrap mt-2">
                {#if alertState.current.submsg === 'preset'}
                    <Button variant={cardExportType === '' ? 'primary' : 'outline'} className="h-auto min-h-14 flex-1 px-2 py-4 {cardExportType === '' ? '' : 'text-subtext'}" aria-pressed={cardExportType === ''} onclick={() => {cardExportType = ''}}>Risupreset</Button>
                {:else if alertState.current.submsg === 'module'}
                    <Button variant={cardExportType === '' ? 'primary' : 'outline'} className="h-auto min-h-14 flex-1 px-2 py-4 {cardExportType === '' ? '' : 'text-subtext'}" aria-pressed={cardExportType === ''} onclick={() => {cardExportType = ''}}>RisuM</Button>
                {:else}
                    <Button variant={cardExportType === '' ? 'primary' : 'outline'} className="h-auto min-h-14 flex-1 px-2 py-4 {cardExportType === '' ? '' : 'text-subtext'}" aria-pressed={cardExportType === ''} onclick={() => {
                        cardExportType = ''
                        cardExportType2 = 'charxJpeg'
                    }}>Character Card V3</Button>
                    <Button variant={cardExportType === 'ccv2' ? 'primary' : 'outline'} className="ml-2 h-auto min-h-14 flex-1 px-2 py-4 {cardExportType === 'ccv2' ? '' : 'text-subtext'}" aria-pressed={cardExportType === 'ccv2'} onclick={() => {cardExportType = 'ccv2'}}>Character Card V2</Button>
                {/if}
            </div>
            {#if alertState.current.submsg === '' && cardExportType === ''}
                <span class="text-maintext mt-4">{language.format}</span>
                <Select bind:value={cardExportType2} className="mt-2">
                    <SelectOption value="charx">CHARX</SelectOption>
                    <SelectOption value="charxJpeg">CHARX-JPEG</SelectOption>
                    <SelectOption value="">PNG</SelectOption>
                    <SelectOption value="json">JSON</SelectOption>
                </Select>
                <div class="mt-4 flex items-center justify-between gap-4">
                    <div class="flex min-w-0 flex-col">
                        <span class="text-maintext">{language.imageCompression}</span>
                        <span class="text-subtext text-sm">{language.help.imageCompression}</span>
                    </div>
                    <Switch className="shrink-0" bind:checked={DBState.db.imageCompression} />
                </div>
            {/if}
            <Button className="mt-4" onclick={() => {
                setAlert({
                    type: 'none',
                    msg: JSON.stringify({
                        type: cardExportType,
                        type2: cardExportType2
                    })
                })
            }}>{language.export}</Button>
        </div>
    </div>

{:else if alertState.current.type === 'selectModule'}
    <ModuleChatMenu alertMode onSelect={(d) => {
        setAlert({
            type: 'none',
            msg: d
        })
    }} />
{/if}

<Dialog
    open={alertState.current.type === 'addchar'}
    size="lg"
    onOpenChange={(v) => {
        if (!v && alertState.current.type === 'addchar') {
            setAlert({ type: 'none', msg: 'cancel' })
        }
    }}
>
    {#snippet title()}
        {language.addCharacter}
    {/snippet}

    <div class="flex flex-col gap-2">
        <button
            class="add-character-option add-character-option-featured"
            onclick={() => setAlert({ type: 'none', msg: 'importFromRealm' })}
        >
            <span class="flex min-w-0 flex-col items-start text-left">
                <span class="text-xl font-bold">{language.importFromRealm}</span>
                <span class="text-sm text-subtext">{language.importFromRealmDesc}</span>
            </span>
            <ChevronRightIcon size={20} />
        </button>

        <button
            class="add-character-option"
            data-file-picker
            onclick={() => setAlert({ type: 'none', msg: 'importCharacter' })}
        >
            <span>{language.importCharacterAndPackage}</span>
            <ChevronRightIcon size={18} />
        </button>

        <button
            class="add-character-option"
            onclick={() => setAlert({ type: 'none', msg: 'createfromScratch' })}
        >
            <span>{language.createfromScratch}</span>
            <ChevronRightIcon size={18} />
        </button>

    </div>
</Dialog>

<Dialog
    open={alertState.current.type === 'error'}
    onConfirm={alertClear}
    size="lg"
    onOpenChange={(v) => {
        if (!v && alertState.current.type === 'error') {
            alertClear()
        }
    }}
>
    {#snippet title()}
        <span class="text-danger">{language.error}</span>
    {/snippet}

    <div class="flex flex-col gap-2">
        <span class="text-maintext wrap-break-word">{alertState.current.msg}</span>
        {#if alertState.current.submsg}
            <span class="text-subtext text-sm">{alertState.current.submsg}</span>
        {/if}

        {#if alertState.current.stackTrace}
            <div class="mt-2">
                <Button variant="outline" size="sm" onclick={() => showDetails = !showDetails}>
                    {showDetails ? language.hideErrorDetails : language.showErrorDetails}
                    {#if showDetails}
                        <XIcon class="inline ml-2" />
                    {:else}
                        <ChevronRightIcon class="inline ml-2" />
                    {/if}
                </Button>
                {#if showDetails}
                    <div class="stack-trace-wrap">
                        <button
                            class="stack-trace-copy"
                            onclick={() => copyToClipboard(stackTraceCodeBlock, 'stack-trace')}
                            title={language.copy}
                            aria-label={language.copy}
                        >
                            {#if copiedKey === 'stack-trace'}
                                <CheckIcon size={12} />
                            {:else}
                                <CopyIcon size={12} />
                            {/if}
                        </button>
                        <pre class="stack-trace">{stackTraceCodeBlock}</pre>
                    </div>
                {/if}
            </div>
        {/if}
    </div>

    {#snippet footer()}
        <Button onclick={alertClear}>{language.confirm}</Button>
    {/snippet}
</Dialog>

<Dialog
    open={alertState.current.type === 'normal'}
    onConfirm={alertClear}
    onOpenChange={(v) => {
        if (!v && alertState.current.type === 'normal') {
            alertClear()
        }
    }}
>
    <div class="flex flex-col gap-2">
        <span>{alertState.current.msg}</span>
    </div>

    {#snippet footer()}
        <Button onclick={alertClear}>{language.confirm}</Button>
    {/snippet}
</Dialog>

{#snippet markdownFooter()}
    <Button onclick={alertClear}>{language.confirm}</Button>
{/snippet}

<Dialog
    open={alertState.current.type === 'markdown'}
    size="lg"
    footer={alertState.current.hideConfirm ? undefined : markdownFooter}
    onOpenChange={(v) => {
        if (!v && alertState.current.type === 'markdown') {
            alertClear()
        }
    }}
>
    <div class="overflow-y-auto">
        <div class="chattext prose chattext2 risu-rich-text">
            {#await ParseMarkdown(alertState.current.msg) then msg}
                {@html msg}
            {/await}
        </div>
    </div>

</Dialog>

<Dialog
    open={alertState.current.type === 'select'}
    closable={false}
    dismissible={alertState.current.closeOnOutsideClick ?? true}
    onOpenChange={(v) => {
        if (!v && alertState.current.type === 'select') {
            setAlert({ type: 'none', msg: '-1' })
        }
    }}
>
    {#if alertState.current.type === 'select'}
        {const hasDisplay = $derived(alertState.current.msg.startsWith('__DISPLAY__'))}
        {const raw = $derived(hasDisplay ? alertState.current.msg.substring(11) : alertState.current.msg)}
        {const parts = $derived(raw.split('||'))}
        {const prompt = $derived(hasDisplay ? parts[0] : '')}
        {const options = $derived(hasDisplay ? parts.slice(1) : parts)}
        <div class="flex flex-col gap-3">
            {#if prompt}
                <p class="text-maintext">{prompt}</p>
            {/if}
            <div class="flex flex-col gap-2">
                {#each options as label, i}
                    <Button
                        variant="outline"
                        className="w-full justify-start"
                        onclick={() => setAlert({ type: 'none', msg: i.toString() })}
                    >
                        {label}
                    </Button>
                {/each}
            </div>
        </div>
    {/if}
</Dialog>

<Dialog
    open={alertState.current.type === 'input'}
    closable={false}
    dismissible={false}
    onCloseAutoFocus={(event) => {
        if (suppressInputFocusRestore) event.preventDefault()
        suppressInputFocusRestore = false
    }}
>
    <div class="flex flex-col gap-3">
        {#if alertState.current.msg}
            <p class="text-maintext">{alertState.current.msg}</p>
        {/if}
        <Input
            bind:value={input}
            id="alert-input"
            hideText={alertState.current.hideText}
            autocomplete="off"
            list="alert-input-list"
            fullwidth
            onkeydown={(e) => {
                if (e.key !== 'Enter') return
                e.stopPropagation()
                if (e.isComposing) {
                    const target = e.currentTarget as HTMLInputElement
                    setTimeout(() => {
                        input = target.value
                        submitAlertInput(false)
                    }, 0)
                    return
                }
                e.preventDefault()
                submitAlertInput(false)
            }}
        />
        {#if alertState.current.datalist}
            <datalist id="alert-input-list">
                {#each alertState.current.datalist as item}
                    <option
                        value={item[0]}
                        label={item[1] ? item[1] : item[0]}
                    >{item[1] ? item[1] : item[0]}</option>
                {/each}
            </datalist>
        {/if}
    </div>
    {#snippet footer()}
        <Button variant="outline" onclick={alertClear}>{language.cancel}</Button>
        <Button onclick={() => submitAlertInput()}>{language.confirm}</Button>
    {/snippet}
</Dialog>

<ConfirmationDialogs />

<ProgressDialog
    open={alertState.current.type === 'wait' || alertState.current.type === 'progress'}
    title={alertState.current.title}
    message={alertState.current.msg}
    progress={alertState.current.type === 'progress' ? (alertState.current.progress ?? 0) : null}
    progressDetail={alertState.current.progressDetail}
/>

{#if overlayState.togglePresetsOpen}
    <TogglePresetList />
{/if}

<style>
    .add-character-option {
        display: flex;
        width: 100%;
        min-height: 2.75rem;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 0.625rem 1rem;
        border: 1px solid var(--risu-theme-darkborderc);
        border-radius: 0.5rem;
        background-color: transparent;
        color: var(--risu-theme-maintext);
        transition-property: background-color, color;
        transition-duration: var(--risu-duration-fast);
        transition-timing-function: ease;
    }

    .add-character-option:is(:hover, :focus-visible) {
        background-color: color-mix(in srgb, var(--risu-theme-selected) 30%, transparent);
    }

    .add-character-option :global(svg) {
        flex: none;
        color: var(--risu-theme-subtext);
        transition: color var(--risu-duration-fast) ease;
    }

    .add-character-option-featured {
        min-height: 6.5rem;
        padding: 1.25rem;
        background-color: color-mix(in srgb, var(--risu-theme-selected) 18%, transparent);
    }

    .stack-trace-wrap {
        position: relative;
        margin-top: 0.5rem;
    }

    .stack-trace {
        background-color: var(--risu-theme-lightbg);
        color: var(--risu-theme-subtext);
        border: 1px solid var(--risu-theme-darkborderc);
        border-radius: 0.25rem;
        padding: 0.75rem 2.75rem 0.75rem 0.75rem;
        font-family: monospace;
        font-size: 0.75rem;
        white-space: pre-wrap;
        word-break: break-all;
        max-height: 200px;
        overflow-y: auto;
    }

    .stack-trace-copy {
        position: absolute;
        top: 0.5rem;
        right: 0.5rem;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 1.75rem;
        height: 1.75rem;
        border: 1px solid var(--risu-theme-darkborderc);
        border-radius: 0.375rem;
        background-color: var(--risu-theme-darkbg);
        color: var(--risu-theme-subtext);
        transition-property: background-color, color, border-color;
        transition-duration: calc(200ms * var(--risu-animation-duration-multiplier));
        transition-timing-function: ease;
    }

    .stack-trace-copy:is(:hover, :focus-visible) {
        background-color: var(--risu-theme-lightbg);
        color: var(--risu-theme-maintext);
    }

</style>
