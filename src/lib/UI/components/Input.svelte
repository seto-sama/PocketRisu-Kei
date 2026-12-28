<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import type { HTMLInputAttributes } from 'svelte/elements'
  import { cn } from 'src/lib/utils'
  import { createDebouncedDraftWriter } from 'src/ts/storage/draftPersistence'
  import { INPUT_COMMIT_DEBOUNCE_MS, type InputCommitMode } from 'src/ts/inputCommit'
  import { onPopupEditorRequest } from 'src/ts/gui/editableField'
  import { showPopupEditor } from 'src/ts/stores.svelte'

  type InputEvent = Event & { currentTarget: EventTarget & HTMLInputElement }

  interface Props extends Omit<
    HTMLInputAttributes,
    'class' | 'value' | 'size' | 'ref' | 'oninput' | 'onchange' | 'onblur' | 'onkeydown'
  > {
    ref?: HTMLInputElement | null
    value?: string
    size?: 'sm' | 'md' | 'lg' | 'xl'
    className?: string
    fullwidth?: boolean
    hideText?: boolean
    commitMode?: InputCommitMode
    oncommit?: (value: string) => void
    oninput?: (event: InputEvent) => void
    onchange?: (event: InputEvent) => void
    onkeydown?: (event: KeyboardEvent) => void
  }
  let {
    ref = $bindable(null),
    value = $bindable(),
    size = 'md',
    className = '',
    fullwidth = true,
    hideText = false,
    type = 'text',
    autocomplete,
    commitMode = 'input',
    oncommit = () => {},
    oninput,
    onchange,
    onkeydown,
    ...rest
  }: Props = $props()
  let draftValue = $state(untrack(() => value ?? ''))
  let dirty = $state(false)
  let composing = $state(false)
  const sizeClasses = {
    sm: 'h-8 min-h-8 text-sm',
    md: 'h-10 min-h-10 text-base',
    lg: 'h-11 min-h-11 text-base',
    xl: 'h-12 min-h-12 text-lg',
  }
  const classes = $derived(
    cn(
      'risu-field risu-field-border min-w-0 rounded-md bg-transparent px-2.5 py-1 text-maintext disabled:cursor-not-allowed disabled:opacity-50',
      sizeClasses[size],
      fullwidth && 'w-full',
      className,
    ),
  )

  function commit(nextValue = draftValue) {
    writer.cancel()
    draftValue = nextValue
    dirty = false
    if (nextValue === (value ?? '')) return
    value = nextValue
    oncommit(nextValue)
  }
  const writer = createDebouncedDraftWriter<string>(nextValue => {
    if (!composing) commit(nextValue)
  }, INPUT_COMMIT_DEBOUNCE_MS)

  function scheduleCommit() {
    if (composing) return
    if (commitMode === 'input') commit()
    else if (commitMode === 'debounce') writer.schedule(draftValue)
  }

  function handleInput(event: InputEvent) {
    draftValue = event.currentTarget.value
    dirty = draftValue !== (value ?? '')
    scheduleCommit()
    oninput?.(event)
  }

  function handleChange(event: InputEvent) {
    if (commitMode !== 'input') commit()
    onchange?.(event)
  }

  function handleBlur() {
    if (commitMode !== 'input') commit()
  }

  function handleKeydown(event: KeyboardEvent) {
    if (!composing && event.key === 'Enter' && commitMode !== 'input') commit()
    if (!composing && event.key === 'Escape' && dirty) {
      event.preventDefault()
      writer.cancel()
      draftValue = value ?? ''
      dirty = false
    }
    onkeydown?.(event)
  }

  function handleCompositionEnd(event: CompositionEvent & { currentTarget: HTMLInputElement }) {
    composing = false
    draftValue = event.currentTarget.value
    dirty = draftValue !== (value ?? '')
    scheduleCommit()
  }

  function openPopupEditor() {
    const input = ref!
    showPopupEditor({
      value: draftValue,
      title: input.labels?.[0]?.textContent?.trim() || input.getAttribute('aria-label') || input.placeholder,
      mode: 'plain',
      onCommit: nextValue => {
        input.value = nextValue
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      },
    })
  }
  $effect(() => {
    const externalValue = value ?? ''
    if (!dirty && externalValue !== draftValue) draftValue = externalValue
  })
  onDestroy(() => {
    if (dirty) commit()
    else writer.cancel()
  })
</script>

<input
  bind:this={ref}
  type={hideText ? 'password' : type}
  autocomplete={hideText ? 'new-password' : autocomplete}
  value={draftValue}
  class={classes}
  data-slot="input"
  oninput={handleInput}
  onchange={handleChange}
  onblur={handleBlur}
  onkeydown={handleKeydown}
  oncompositionstart={() => (composing = true)}
  oncompositionend={handleCompositionEnd}
  {...rest}
  {@attach onPopupEditorRequest(openPopupEditor)}
/>
