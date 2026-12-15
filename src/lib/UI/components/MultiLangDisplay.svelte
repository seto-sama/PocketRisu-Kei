<script lang="ts">
    import { ParseMarkdown } from 'src/ts/parser/parser'
    import { parseMultilangString, toLangName } from 'src/ts/util'
    import { DBState } from 'src/ts/stores.svelte'
    import { RadioGroup } from 'bits-ui'
    import Button from './Button.svelte'
    import { cn } from 'src/lib/utils'

    interface Props {
        value: string
        markdown?: boolean
        showLanguageSelector?: boolean
        className?: string
        contentClass?: string
    }

    let { value, markdown = false, showLanguageSelector = true, className = '', contentClass = '' }: Props = $props()
    let valueObject: { [code: string]: string } = $derived(parseMultilangString(value))

    let userLang = $derived(DBState.db.language)

    let defaultLang = $derived.by(() => {
        if (valueObject[userLang] !== undefined) return userLang
        if (valueObject['en'] !== undefined) return 'en'
        return 'xx'
    })

    let selectedLang = $derived(defaultLang)

    let sortedLangs = $derived.by(() => {
        const keys = Object.keys(valueObject)
        const prioritized = keys.find(k => k === userLang)
        if (!prioritized) return { priority: null, rest: keys }
        return {
            priority: prioritized,
            rest: keys.filter(k => k !== prioritized),
        }
    })
</script>

{#snippet langButton(lang: string)}
    <!-- The display sits inside clickable cards; picking a language must not activate them. -->
    <RadioGroup.Item value={lang} onclick={event => event.stopPropagation()}>
        {#snippet child({ props })}
            <Button
                {...props}
                size="sm"
                variant={selectedLang === lang ? 'primary' : 'outline'}
                className={selectedLang === lang ? '' : 'text-subtext'}
            >
                {toLangName(lang)}
            </Button>
        {/snippet}
    </RadioGroup.Item>
{/snippet}

<div class={cn('flex flex-col', className)}>
    {#if showLanguageSelector}
        <RadioGroup.Root
            value={selectedLang}
            onValueChange={lang => {
                selectedLang = lang
            }}
            orientation="horizontal"
            class="flex max-w-fit flex-wrap items-center gap-2 px-1 pb-1"
        >
            {#if sortedLangs.priority}
                {#if sortedLangs.priority !== 'xx' || Object.keys(valueObject).length === 1}
                    {@render langButton(sortedLangs.priority)}
                {/if}
                {#if sortedLangs.rest.length > 0}
                    <div class="border-l border-l-selected h-6"></div>
                {/if}
            {/if}
            {#each sortedLangs.rest as lang (lang)}
                {#if lang !== 'xx' || Object.keys(valueObject).length === 1}
                    {@render langButton(lang)}
                {/if}
            {/each}
        </RadioGroup.Root>
    {/if}
    {#if markdown}
        <div class={cn('ml-2 max-w-full wrap-break-word text chat chattext prose', contentClass)}>
            {#await ParseMarkdown(valueObject[selectedLang]) then md}
                {@html md}
            {/await}
        </div>
    {:else}
        <div class={cn('ml-2 max-w-full wrap-break-word text chat chattext prose', contentClass)}>
            {valueObject[selectedLang]}
        </div>
    {/if}
</div>
