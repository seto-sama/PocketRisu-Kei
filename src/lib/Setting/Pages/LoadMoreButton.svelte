<script lang="ts" generics="T, Id extends string | number">
  import { language } from 'src/lang'
  import { notifyError } from 'src/ts/alert.svelte'
  import Button from 'src/lib/UI/components/Button.svelte'
  import type { LogPager } from './logPager.svelte'

  let { pager }: { pager: LogPager<T, Id> } = $props()
</script>

{#if pager.hasMore}
  <div class="flex justify-center mt-3">
    <Button variant="outline" size="sm" disabled={pager.loadingMore} onclick={() => pager.loadMore(notifyError)}>
      {pager.loadingMore ? language.systemLogsLoading : language.systemLogsLoadMore}
    </Button>
  </div>
{/if}
