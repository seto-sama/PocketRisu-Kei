<script lang="ts">
  import { Checkbox } from 'bits-ui'
  import { CheckIcon, MinusIcon } from '@lucide/svelte'
  import { cn } from 'src/lib/utils'

  interface Props {
    size?: 'default' | 'sm'
    check?: boolean
    indeterminate?: boolean
    onChange?: (checked: boolean) => void
    margin?: boolean
    name?: string
    hiddenName?: boolean
    reverse?: boolean
    className?: string
    grayText?: boolean
    card?: boolean
    cardUncheckedFill?: boolean
    checkedColor?: 'default' | 'primary'
    disabled?: boolean
    children?: import('svelte').Snippet
  }
  let {
    size = 'default',
    check = $bindable(false),
    indeterminate = $bindable(false),
    onChange,
    margin = true,
    name = '',
    hiddenName = false,
    reverse = false,
    className = '',
    grayText = false,
    card = false,
    cardUncheckedFill = true,
    checkedColor = 'default',
    disabled = false,
    children,
  }: Props = $props()
  const onPrimary = $derived(checkedColor === 'primary' || !card)
  const controlClass = $derived(
    cn(
      'risu-check-box box-border flex shrink-0 items-center justify-center border transition-colors duration-150',
      size === 'sm' ? 'm-0.5 size-4' : 'size-5 min-h-5 min-w-5',
      card || size === 'sm' ? 'rounded' : 'rounded-md',
      check || indeterminate
        ? onPrimary
          ? 'border-primary bg-primary'
          : 'border-lightborderc bg-lightborderc'
        : cn('border-darkborderc', card && cardUncheckedFill ? 'bg-darkbg/50 mix-blend-multiply' : 'bg-transparent'),
    ),
  )
  const IndicatorIcon = $derived(indeterminate ? MinusIcon : CheckIcon)
</script>

<Checkbox.Root
  bind:checked={check}
  bind:indeterminate
  {disabled}
  aria-label={name || undefined}
  onCheckedChange={onChange}
  class={cn(
    'risu-check border-0 bg-transparent p-0 leading-none items-center gap-2 text-left select-none',
    (hiddenName || (!name && !children)) && 'risu-check-solo',
    hiddenName ? 'flex size-5 min-h-5 min-w-5 shrink-0' : 'inline-flex',
    disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
    grayText ? 'text-subtext' : 'text-maintext',
    margin && 'mr-2',
    className,
  )}
>
  {#if reverse && !hiddenName}
    <span>{name} {@render children?.()}</span>
  {/if}
  <span class={controlClass} aria-hidden="true">
    <IndicatorIcon
      class={cn(
        size === 'sm' ? 'size-2.5 shrink-0' : 'size-3 shrink-0',
        onPrimary ? 'text-on-primary' : 'text-themewhite',
        !check && !indeterminate && 'invisible',
      )}
      strokeWidth={5}
    />
  </span>
  {#if !reverse && !hiddenName}
    <span>{name} {@render children?.()}</span>
  {/if}
</Checkbox.Root>
