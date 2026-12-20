<script lang="ts">
  import { language } from 'src/lang'
  import type { Proposal } from 'src/ts/assistant/types'
  import { applyProposal, assistantState, canApply, revertProposal } from 'src/ts/assistant/assistantClient.svelte'
  import Checkbox from '../UI/components/Checkbox.svelte'
  import AssistantDiff from './AssistantDiff.svelte'

  let { change }: { change: Proposal } = $props()

  const applied = $derived(change.status === 'applied')
  const editable = $derived(canApply(change) || !!change.revert)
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
        bind:check={() => applied, checked => (checked ? applyProposal(change) : revertProposal(change))}
        disabled={assistantState.streaming}
        name={`${change.target} · ${language.apply}`}
        hiddenName
        margin={false}
      />
    {/if}
  </div>
  {#if change.swipeCount > 1}
    <p class="px-2 py-1 text-xs text-warning">{language.assistant.removeSwipes(change.swipeCount)}</p>
  {/if}
  <AssistantDiff before={change.before} after={change.after} />
  {#if change.translation}
    <p class="border-y border-darkborderc px-2 py-1 text-xs text-subtext">{language.assistant.translation}</p>
    <AssistantDiff before={change.translation.before} after={change.translation.after} />
  {/if}
  {#if change.target.includes('.module.') || change.target.startsWith('modules.')}
    <p class="border-t border-darkborderc px-2 py-1 text-xs text-warning">{language.assistant.shared}</p>
  {/if}
  {#if change.status === 'stale' || change.error}
    <p class="border-t border-darkborderc px-2 py-1 text-xs text-warning">
      {change.error ? language.assistant.revertFailed : language.assistant.stale}
    </p>
  {/if}
</div>
