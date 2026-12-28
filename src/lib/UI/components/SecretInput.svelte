<script lang="ts">
  import { language } from 'src/lang'
  import { EyeIcon, EyeOffIcon } from '@lucide/svelte'
  import Input from './Input.svelte'
  import type { ComponentProps } from 'svelte'

  interface Props {
    value: string
    placeholder?: string
    fullwidth?: boolean
    className?: string
    size?: ComponentProps<typeof Input>['size']
  }
  let { value = $bindable(), placeholder = '', fullwidth = false, className = '', size = 'md' }: Props = $props()
  let revealed = $state(false)
</script>

<div class={['relative', { 'w-full': fullwidth }]}>
  <Input
    {size}
    className={`pr-10 w-full ${className}`}
    autocomplete="off"
    {placeholder}
    hideText={!revealed}
    bind:value
    commitMode="blur"
    fullwidth
  />
  <button
    type="button"
    class="absolute right-2 top-1/2 -translate-y-1/2 text-subtext risu-interactive-foreground transition-colors"
    title={revealed ? language.secretInputHide : language.secretInputShow}
    onclick={() => {
      revealed = !revealed
    }}
    tabindex="-1"
  >
    {#if revealed}
      <EyeOffIcon size={16} />
    {:else}
      <EyeIcon size={16} />
    {/if}
  </button>
</div>
