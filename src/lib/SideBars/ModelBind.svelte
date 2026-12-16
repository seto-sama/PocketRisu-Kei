<script lang="ts">
    import { DBState, selIdState } from 'src/ts/stores.svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'

    import { language } from 'src/lang'
    import { ChevronDownIcon } from '@lucide/svelte'
    import { Collapsible } from 'bits-ui'
    import ModelPresetList from '../UI/ModelPresetList.svelte'
    import Switch from '../UI/components/Switch.svelte'
    import Button from '../UI/components/Button.svelte'
    import { emptyModelBinding } from 'src/ts/preset/types'

    let currentChat = $derived(
        DBState.db.characters[selIdState.selId]?.chats?.[getChatPage(DBState.db.characters[selIdState.selId])],
    )

    let auxExpanded = $state(false)

    // Svelte bindings reject undefined, so seed legacy chats and normalize each field.
    function ensureBinding() {
        if (!currentChat) return
        if (!currentChat.modelBinding) {
            const def = DBState.db.defaultModelBinding
            currentChat.modelBinding = def ? structuredClone($state.snapshot(def)) : emptyModelBinding()
        }
        const b = currentChat.modelBinding
        b.main ??= ''
        b.sub ??= ''
        b.separateAux ??= false
        b.aux ??= { memory: '', translate: '', otherAx: '' }
        b.aux.memory ??= ''
        b.aux.translate ??= ''
        b.aux.otherAx ??= ''
    }

    // All chats use model-preset mode; legacy mode fields are ignored.
    $effect(() => {
        if (currentChat) ensureBinding()
    })
</script>

<div class="flex flex-col gap-1 mt-4">
    <div class="text-[11px] text-subtext px-1">{language.modelPresetBindingTitle}</div>

    {#if currentChat?.modelBinding}
        <ModelPresetList showConfigure warnIfEmpty bind:value={currentChat.modelBinding.main} />
        <Collapsible.Root bind:open={auxExpanded} class="flex flex-col gap-1">
            <div class="flex gap-1 items-stretch">
                <div class="flex-1 min-w-0">
                    <ModelPresetList showConfigure warnIfEmpty bind:value={currentChat.modelBinding.sub} />
                </div>
                <Collapsible.Trigger>
                    {#snippet child({ props })}
                        <Button {...props} size="icon" className="shrink-0" title={language.seperateModelsForAxModels}>
                            <ChevronDownIcon class={`transition-transform${auxExpanded ? ' rotate-180' : ''}`} />
                        </Button>
                    {/snippet}
                </Collapsible.Trigger>
            </div>
            <Collapsible.Content>
                {#snippet child({ props, open })}
                    {#if open}
                        <div {...props} class="flex flex-col gap-1 mt-1 pl-2 border-l border-selected">
                            <div class="w-full flex items-center justify-between gap-2 min-h-10 rounded-md px-1">
                                <span class="min-w-0">{language.seperateModelsForAxModels}</span>
                                <Switch className="shrink-0" bind:checked={currentChat.modelBinding.separateAux} />
                            </div>
                            <div class="text-[11px] text-subtext px-1">{language.axModelMemory}</div>
                            <ModelPresetList
                                showConfigure
                                blankable
                                disabled={!currentChat.modelBinding.separateAux}
                                bind:value={currentChat.modelBinding.aux.memory}
                            />
                            <div class="text-[11px] text-subtext px-1">{language.axModelTranslate}</div>
                            <ModelPresetList
                                showConfigure
                                blankable
                                disabled={!currentChat.modelBinding.separateAux}
                                bind:value={currentChat.modelBinding.aux.translate}
                            />
                            <div class="text-[11px] text-subtext px-1">{language.axModelOther}</div>
                            <ModelPresetList
                                showConfigure
                                blankable
                                disabled={!currentChat.modelBinding.separateAux}
                                bind:value={currentChat.modelBinding.aux.otherAx}
                            />
                        </div>
                    {/if}
                {/snippet}
            </Collapsible.Content>
        </Collapsible.Root>
    {/if}
</div>
