<script lang="ts">
  interface Props {
    value: string
    children?: import('svelte').Snippet
  }
  let { value, children }: Props = $props()
</script>

<option {value} class="bg-darkbg appearance-none">{@render children?.()}</option>
