<script lang="ts">
  interface Props {
    onClick: () => void
    label?: string
    children: import('svelte').Snippet
  }
  let { onClick, label, children }: Props = $props()
</script>

<button type="button" onclick={onClick} class="ico" aria-label={label}>
  {@render children()}
</button>

<style>
  .ico {
    cursor: pointer;
    border-radius: var(--radius-md);
    height: 3.5rem;
    width: 3.5rem;
    min-height: 3.5rem;
    --tw-shadow-color: 0, 0, 0;
    --tw-shadow: 0 10px 15px -3px rgba(var(--tw-shadow-color), 0.1), 0 4px 6px -2px rgba(var(--tw-shadow-color), 0.05);
    -webkit-box-shadow:
      var(--tw-ring-offset-shadow, 0 0 transparent), var(--tw-ring-shadow, 0 0 transparent), var(--tw-shadow);
    box-shadow: var(--tw-ring-offset-shadow, 0 0 transparent), var(--tw-ring-shadow, 0 0 transparent), var(--tw-shadow);
    background-color: var(--risu-theme-button);
    color: var(--risu-theme-maintext);
    display: flex;
    justify-content: center;
    align-items: center;
    transition-property: background-color, border-color, color, fill, stroke;
    transition-duration: var(--risu-duration-fast);
    transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
  }

  .ico:is(:hover, :focus-visible, :global(.risu-chosen-item) *) {
    background-color: var(--risu-theme-lightborderc);
  }
</style>
