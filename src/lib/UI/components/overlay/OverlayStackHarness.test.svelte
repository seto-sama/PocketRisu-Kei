<script lang="ts">
  import Dialog from '../Dialog.svelte'
  import Select from '../Select.svelte'
  import SelectOption from '../SelectOption.svelte'
  let open = $state(true)
  let value = $state('first')
</script>

<Dialog bind:open>
  {#snippet title()}Overlay test{/snippet}
  <Select bind:value>
    <SelectOption value="first">First</SelectOption>
    <SelectOption value="second">Second</SelectOption>
  </Select>
</Dialog>
