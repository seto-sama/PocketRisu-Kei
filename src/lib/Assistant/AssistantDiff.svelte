<script lang="ts">
  import { loadDiffModule, visibleDiffLines } from 'src/ts/gui/textDiff'

  let { before, after }: { before: string; after: string } = $props()

  const lineClass = { '-': 'bg-danger/15 text-danger', '+': 'bg-success/15 text-success', ' ': 'text-subtext' }
  type Line = { kind: '+' | '-' | ' '; text: string } | { kind: 'gap' }
  let lines = $state<Line[]>()

  $effect(() => {
    const from = before
    const to = after
    let current = true
    void loadDiffModule().then(({ diffLines }) => {
      if (!current) return
      const all = diffLines(from, to).flatMap(part => {
        const kind = part.added ? '+' : part.removed ? '-' : ' '
        return part.value
          .replace(/\n$/, '')
          .split('\n')
          .map((text): Line => ({ kind, text }))
      })
      const visible = visibleDiffLines(
        all.map(line => line.kind !== ' '),
        true,
        2,
      )
      lines = all.flatMap((line, index): Line[] =>
        visible[index] ? [line] : index > 0 && visible[index - 1] ? [{ kind: 'gap' }] : [],
      )
    })
    return () => (current = false)
  })
</script>

<div class="max-h-64 overflow-auto font-mono text-xs leading-relaxed">
  {#each lines ?? [] as line, index (index)}
    {#if line.kind === 'gap'}
      <div class="px-2 text-subtext">⋯</div>
    {:else}
      <div class="whitespace-pre-wrap break-words px-2 {lineClass[line.kind]}">
        <span class="select-none opacity-60">{line.kind}</span>
        {line.text || ' '}
      </div>
    {/if}
  {/each}
</div>
