<script lang="ts">
  import { ParseMarkdown } from 'src/ts/parser/parser'
  import { parseMultilangString, toLangName } from 'src/ts/util'
  import { DBState } from 'src/ts/stores.svelte'
  import { RadioGroup } from 'bits-ui'
  import Button from './Button.svelte'
  import { cn } from 'src/lib/utils'

  interface Props {
    value: string
    className?: string
    contentClass?: string
  }
  let { value, className = '', contentClass = '' }: Props = $props()
  let valueObject: { [code: string]: string } = $derived(parseMultilangString(value))
  let userLang = $derived(DBState.db.language)
  let defaultLang = $derived.by(() => {
    if (valueObject[userLang] !== undefined) return userLang
    if (valueObject['en'] !== undefined) return 'en'
    return 'xx'
  })
  let selectedLang = $derived(defaultLang)
  const langs = $derived(Object.keys(valueObject))
  const priorityLang = $derived(langs.includes(userLang) ? userLang : null)
  const restLangs = $derived(langs.filter(lang => lang !== priorityLang))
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
  <RadioGroup.Root
    bind:value={selectedLang}
    orientation="horizontal"
    class="flex max-w-fit flex-wrap items-center gap-2 px-1 pb-1"
  >
    {#if priorityLang}
      {#if priorityLang !== 'xx' || langs.length === 1}
        {@render langButton(priorityLang)}
      {/if}
      {#if restLangs.length > 0}
        <div class="border-l border-l-selected h-6"></div>
      {/if}
    {/if}
    {#each restLangs as lang (lang)}
      {#if lang !== 'xx' || langs.length === 1}
        {@render langButton(lang)}
      {/if}
    {/each}
  </RadioGroup.Root>
  <div class={cn('ml-2 max-w-full wrap-break-word text chat chattext prose', contentClass)}>
    {#await ParseMarkdown(valueObject[selectedLang]) then md}
      {@html md}
    {/await}
  </div>
</div>
