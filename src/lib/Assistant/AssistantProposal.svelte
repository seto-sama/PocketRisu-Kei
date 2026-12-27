<script lang="ts">
  import { language } from 'src/lang'
  import type { Proposal } from 'src/ts/assistant/types'
  import { assistantState, canApply, canRevert } from 'src/ts/assistant/assistantClient.svelte'
  import Checkbox from '../UI/components/Checkbox.svelte'
  import AssistantDiff from './AssistantDiff.svelte'
  import AssistantTarget from './AssistantTarget.svelte'

  let { change, toggle }: { change: Proposal; toggle: (checked: boolean) => void } = $props()

  const applied = $derived(change.status === 'applied')
  const editable = $derived(canApply(change) || canRevert(change))
</script>

<div class="mt-2 overflow-hidden rounded-md border border-darkborderc bg-darkbg/60">
  <div class="flex items-center gap-1.5 border-b border-darkborderc px-2 py-1.5 text-xs">
    {#if change.kind !== 'edit'}
      <span class="shrink-0 font-medium {change.kind === 'add' ? 'text-success' : 'text-danger'}">
        {change.kind === 'add' ? language.assistant.adding : language.assistant.removing}
      </span>
    {/if}
    <code class="min-w-0 flex-1 break-all">{change.target}</code>
    {#if !editable && change.status !== 'pending' && change.status !== 'stale'}
      <span class="shrink-0 {applied ? 'text-success' : 'text-subtext'}">{language.assistant[change.status]}</span>
    {/if}
    {#if editable}
      <Checkbox
        size="sm"
        bind:check={() => applied, toggle}
        disabled={assistantState.streaming}
        name={`${change.target} · ${language.apply}`}
        hiddenName
        margin={false}
      />
    {/if}
  </div>
  <AssistantTarget at={change.at} target={change.target} />
  {#if change.swipeCount > 1}
    <p class="px-2 py-1 text-xs text-warning">{language.assistant.removeSwipes(change.swipeCount)}</p>
  {/if}
  <AssistantDiff before={change.before} after={change.after} />
  {#if change.translation}
    <p class="border-y border-darkborderc px-2 py-1 text-xs text-subtext">{language.assistant.translation}</p>
    <AssistantDiff before={change.translation.before} after={change.translation.after} />
  {/if}
  {#if change.status === 'stale' || change.error}
    <p class="border-t border-darkborderc px-2 py-1 text-xs text-warning">
      {change.error ? language.assistant.revertFailed : language.assistant.stale}
    </p>
  {/if}
</div>
