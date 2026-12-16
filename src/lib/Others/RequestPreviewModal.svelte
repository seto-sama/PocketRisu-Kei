<script lang="ts">
    import { XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import {
        chatProcessState,
        previewBody,
        previewFormated,
        previewSources,
        previewSummaryPending,
        sendChat,
        type OpenAIChat,
        type PromptSource,
    } from 'src/ts/process/index.svelte'
    import { formatChatML } from 'src/ts/process/templates/chatTemplate'
    import IconButton from '../UI/components/IconButton.svelte'
    import ChoiceGroup from '../UI/components/ChoiceGroup.svelte'
    import Dialog from '../UI/components/Dialog.svelte'
    import EmptyState from '../UI/components/EmptyState.svelte'

    interface Props {
        open?: boolean
    }

    type PreviewMode = 'chat' | 'chatml' | 'json'

    let { open = $bindable(false) }: Props = $props()
    let previewMode = $state<PreviewMode>('chat')
    let displayedMode = $state<PreviewMode>('chat')
    let loading = $state(false)
    let error = $state('')
    let messages = $state<OpenAIChat[] | null>(null)
    let summaryPending = $state(false)
    let sources = $state<PromptSource[][]>([])
    let chatml = $state<string | null>(null)
    let requestJson = $state<string | null>(null)
    const hasContent = $derived(
        !!error || (displayedMode === 'json' ? requestJson : displayedMode === 'chatml' ? chatml : messages) !== null,
    )

    const typeOptions = [
        { value: 'chat', label: language.devToolPromptPreview.chat },
        { value: 'chatml', label: language.devToolPromptPreview.chatml },
        { value: 'json', label: 'JSON' },
    ]
    function prettyRequestBody(body: string): string {
        try {
            const request = JSON.parse(body)
            if (request && typeof request === 'object' && typeof request.body === 'string') {
                try {
                    request.body = JSON.parse(request.body)
                } catch {
                    // Some providers intentionally use a non-JSON request body.
                }
            }
            return JSON.stringify(request, null, 2)
        } catch {
            return JSON.stringify({ body }, null, 2)
        }
    }

    async function generatePreview(mode: PreviewMode) {
        if (loading || chatProcessState.busy) return
        if (mode === 'json' ? requestJson !== null : messages !== null) {
            error = ''
            displayedMode = mode
            return
        }

        loading = true
        error = ''

        try {
            const showActualRequest = mode === 'json'
            const success = await sendChat(-1, {
                preview: !showActualRequest,
                previewPrompt: showActualRequest,
            })
            if (!success) return

            if (showActualRequest) {
                requestJson = prettyRequestBody(previewBody)
                displayedMode = mode
                return
            }

            messages = structuredClone(previewFormated)
            sources = previewSources
            summaryPending = previewSummaryPending
            chatml = formatChatML(messages)
            displayedMode = mode
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            chatProcessState.busy = false
            loading = false
        }
    }

    $effect(() => {
        if (!open) return
        const mode = previewMode
        queueMicrotask(() => void generatePreview(mode))
    })
</script>

{#snippet marker(text: string)}
    <div
        class="rounded-xl border border-dashed border-darkborderc bg-darkbg/40 px-3 py-2 text-xs font-medium text-subtext"
    >
        {text}
    </div>
{/snippet}

<Dialog
    bind:open
    size="xl"
    closable={false}
    contentClass="gap-0 p-0"
    bodyClass="min-h-0 flex flex-col"
    ariaLabel={language.devToolPreview.request}
>
    <div class="flex flex-wrap items-center gap-3 px-4 py-3">
        <h2 class="shrink-0 text-lg font-semibold text-maintext">{language.devToolPreview.request}</h2>

        <span class="text-xs text-subtext">{language.promptDiff.viewMode}</span>
        <ChoiceGroup
            variant="pill"
            name="request-preview-type"
            bind:value={previewMode}
            options={typeOptions}
            disabled={loading}
        />

        <IconButton
            className="ml-auto"
            onclick={() => (open = false)}
            title={language.close}
            aria-label={language.close}
        >
            <XIcon size={20} />
        </IconButton>
    </div>

    <div class="relative min-h-80 flex-1 overflow-y-auto px-3 py-4">
        {#if loading && hasContent}
            <div
                class="absolute inset-0 z-10 flex min-h-72 items-center justify-center bg-darkbg/60 text-sm text-subtext backdrop-blur-[1px]"
            >
                {language.devToolTokens.loading}
            </div>
        {/if}
        {#if error}
            <div class="rounded-md border border-danger/50 bg-danger/10 p-3 text-sm text-danger">{error}</div>
        {:else if displayedMode === 'json' && requestJson !== null}
            <pre
                class="max-w-full overflow-auto whitespace-pre-wrap rounded-xl border border-darkborderc bg-lightbg p-3 text-sm text-maintext"><code
                    >{requestJson}</code
                ></pre>
        {:else if displayedMode === 'chatml' && chatml !== null}
            <pre
                class="max-w-full overflow-auto whitespace-pre-wrap rounded-xl border border-darkborderc bg-lightbg p-3 text-sm text-maintext"><code
                    >{chatml}</code
                ></pre>
        {:else if displayedMode === 'chat' && messages !== null}
            <div class="grid gap-3">
                {#each messages as message, index (index)}
                    {@const messageSources = sources[index] ?? []}
                    <article class="flex flex-col gap-2 rounded-xl border border-darkborderc bg-lightbg p-3">
                        <div class="flex min-w-0 flex-col gap-0.5">
                            <h3 class="text-base text-maintext [overflow-wrap:anywhere]">
                                {messageSources.length
                                    ? messageSources.map(source => source.name).join(' + ')
                                    : message.role}
                            </h3>
                            <span class="text-xs text-subtext">
                                {[
                                    ...new Set(messageSources.map(source => source.kind)),
                                    messageSources.length > 0 && message.role,
                                    message.multimodals?.length && `${message.multimodals.length} non-text`,
                                    message.thoughts?.length && `${message.thoughts.length} thought`,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </span>
                        </div>
                        <pre
                            class="mt-2 max-w-full overflow-auto whitespace-pre-wrap border-t border-darkborderc pt-2 text-sm text-maintext"><code
                                >{message.content}</code
                            ></pre>
                    </article>
                    {#if summaryPending && message.memo === 'supaMemory'}
                        {@render marker(language.devToolPromptPreview.summaryPending)}
                    {/if}
                    {#if message.cachePoint}
                        {@render marker(language.cachePoint)}
                    {/if}
                {/each}
            </div>
        {:else}
            <EmptyState
                title={loading ? language.devToolTokens.loading : language.devToolPreview.request}
                description=""
                size="sm"
                className="min-h-72"
            />
        {/if}
    </div>
</Dialog>
