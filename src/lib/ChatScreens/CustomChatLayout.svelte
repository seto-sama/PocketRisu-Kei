<script module lang="ts">
    const guiContainerTags = new Set([
        'SPAN',
        'DIV',
        'P',
        'H1',
        'H2',
        'H3',
        'H4',
        'H5',
        'H6',
        'UL',
        'OL',
        'LI',
        'TABLE',
        'TR',
        'TD',
        'TH',
        'CODE',
        'PRE',
        'BLOCKQUOTE',
        'EM',
        'STRONG',
        'U',
        'DEL',
        'BUTTON',
    ])
</script>

<script lang="ts">
    import type { Snippet } from 'svelte'
    import { observeWithinChatViewport } from 'src/ts/chatViewportObserver'
    import type { CbsConditions } from 'src/ts/parser/cbsCore'
    import { risuChatParser } from 'src/ts/process/scripts'
    import { DBState } from 'src/ts/stores.svelte'
    import { getParsedGuiHtml } from './guiHtmlRenderCache'

    let {
        container,
        cbsConditions,
        textBox,
        senderIcon,
        iconButtons,
        genInfo,
    }: {
        container: HTMLElement | null
        cbsConditions: CbsConditions
        textBox: Snippet
        senderIcon: Snippet
        iconButtons: Snippet
        genInfo: Snippet
    } = $props()

    const root = $derived.by(() => {
        try {
            return getParsedGuiHtml(risuChatParser(DBState.db.guiHTML ?? '', { cbsConditions }))
        } catch {
            return document.createElement('div')
        }
    })

    $effect(() => {
        const element = container
        if (!element || typeof IntersectionObserver === 'undefined') return

        // Keep content ready until the observer supplies its first result.
        element.dataset.risuCustomHtmlVisible = 'true'
        const stopObserving = observeWithinChatViewport(
            [element],
            (_target, visible) => {
                element.dataset.risuCustomHtmlVisible = visible ? 'true' : 'false'
            },
            { once: false },
        )
        return () => {
            stopObserving()
            delete element.dataset.risuCustomHtmlVisible
        }
    })
</script>

{#snippet renderGuiHtmlPart(dom: HTMLElement)}
    {const cssClass = $derived(dom.getAttribute('class') ?? '')}
    {const style = $derived(dom.getAttribute('style') ?? '')}
    {#if dom.tagName === 'IMG'}
        <img class={cssClass} alt="" {style} />
    {:else if dom.tagName === 'A'}
        {const href = $derived(dom.getAttribute('href') ?? '')}
        <a target="_blank" rel="noreferrer" href={href.startsWith('https') ? href : ''} class={cssClass} {style}>
            {@render renderChildren(dom)}
        </a>
    {:else if dom.tagName === 'HR' || dom.tagName === 'BR'}
        <svelte:element this={dom.tagName.toLowerCase()} class={cssClass} {style} />
    {:else if dom.tagName === 'RISUTEXTBOX'}
        {@render textBox()}
    {:else if dom.tagName === 'RISUICON'}
        {@render senderIcon()}
    {:else if dom.tagName === 'RISUBUTTONS'}
        {@render iconButtons()}
    {:else if dom.tagName === 'RISUGENINFO'}
        {@render genInfo()}
    {:else if dom.tagName === 'STYLE'}
        <svelte:element this={'style'}>
            {dom.innerHTML}
        </svelte:element>
    {:else}
        {const tag = $derived(guiContainerTags.has(dom.tagName) ? dom.tagName.toLowerCase() : 'div')}
        <svelte:element this={tag} class={cssClass} {style}>
            {@render renderChildren(dom)}
        </svelte:element>
    {/if}
{/snippet}

{#snippet renderChildren(dom: HTMLElement)}
    {#each dom.childNodes as node}
        {#if node.nodeType === Node.TEXT_NODE}
            {node.textContent}
        {:else if node.nodeType === Node.ELEMENT_NODE}
            {@render renderGuiHtmlPart(node as HTMLElement)}
        {/if}
    {/each}
{/snippet}

{@render renderGuiHtmlPart(root)}
