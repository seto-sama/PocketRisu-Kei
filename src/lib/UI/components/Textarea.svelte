<script lang="ts" module>
  import { DBState, showPopupEditor, selIdState } from 'src/ts/stores.svelte'

  const textClasses = { xs: 'text-xs', sm: 'text-sm', md: 'text-md', lg: 'text-lg', xl: 'text-xl' }
  const textSizes = ['xs', 'sm', 'md', 'lg'] as const
  type TextareaSize = keyof typeof textClasses | 'default'
  export function textareaTextClass(size: TextareaSize = 'default') {
    return textClasses[size === 'default' ? textSizes[DBState.db.textAreaTextSize] : size]
  }

  const heightClasses = {
    20: 'h-20 min-h-20',
    24: 'h-24 min-h-24',
    28: 'h-28 min-h-28',
    32: 'h-32 min-h-32',
    36: 'h-36 min-h-36',
    40: 'h-40 min-h-40',
    48: 'h-48 min-h-48',
    56: 'h-56 min-h-56',
    64: 'h-64 min-h-64',
    72: 'h-72 min-h-72',
    80: 'h-80 min-h-80',
    full: 'h-full',
  }
</script>

<script lang="ts">
  import { onDestroy, untrack, type Snippet } from 'svelte'
  import { autoSizeTextarea } from 'src/ts/gui/autoSizeTextarea.svelte'
  import { textareaScale } from 'src/ts/gui/guisize'
  import { Maximize2Icon, CopyIcon, CheckIcon, EraserIcon } from '@lucide/svelte'
  import { alertConfirm } from 'src/ts/alert.svelte'
  import { copyText } from 'src/ts/clipboard/keiClipboard.svelte'
  import { language } from 'src/lang'
  import IconButton from './IconButton.svelte'
  import IconButtonGroup from './IconButtonGroup.svelte'
  import ImageTagSuggestions from './ImageTagSuggestions.svelte'
  import { listImageTagBundles } from 'src/ts/imageGeneration/tagBundles'
  import { longpress } from 'src/ts/gui/longtouch'
  import { onPopupEditorRequest } from 'src/ts/gui/editableField'
  import { createDebouncedDraftWriter } from 'src/ts/storage/draftPersistence'
  import { INPUT_COMMIT_DEBOUNCE_MS, resolveInputCommitMode, type InputCommitMode } from 'src/ts/inputCommit'
  interface BaseProps {
    size?: TextareaSize
    autocomplete?: 'on' | 'off'
    placeholder?: string
    value: string
    id?: string
    padding?: boolean
    margin?: 'none' | 'top' | 'bottom' | 'both'
    onInput?: () => void
    fullwidth?: boolean
    height?: '20' | '24' | '28' | '32' | '36' | 'full' | 'default'
    className?: string
    optimaizedInput?: boolean
    commitMode?: InputCommitMode
    debounceMs?: number
    oncommit?: (value: string) => void
    ondraft?: (value: string) => void
    onchange?: () => void
    actionBar?: boolean
    readonly?: boolean
    tabindex?: number
    textareaRef?: HTMLTextAreaElement
    onfocus?: (event: FocusEvent & { currentTarget: HTMLTextAreaElement }) => void
    autoResize?: boolean
    onLongPress?: (event: MouseEvent) => void
    contentClassName?: string
    style?: string
    popupTitle?: string
    imageTags?: boolean
  }

  type Props = BaseProps &
    (
      | { actionBarVariant?: 'default'; customActionBar?: never }
      | { actionBarVariant: 'custom'; customActionBar: Snippet<[() => Promise<void>, boolean]> }
    )
  let {
    size = 'default',
    autocomplete = 'off',
    placeholder = '',
    value = $bindable(),
    id = undefined,
    padding = true,
    margin = 'none',
    onInput = () => {},
    fullwidth = false,
    height = 'default',
    className = '',
    optimaizedInput = true,
    commitMode = undefined,
    debounceMs = INPUT_COMMIT_DEBOUNCE_MS,
    oncommit = () => {},
    ondraft = () => {},
    onchange = () => {},
    actionBar = undefined,
    actionBarVariant = 'default',
    customActionBar = undefined,
    readonly = false,
    tabindex = undefined,
    textareaRef = $bindable(),
    onfocus = undefined,
    autoResize = false,
    onLongPress = undefined,
    contentClassName = '',
    style = '',
    popupTitle = '',
    imageTags = false,
  }: Props = $props()
  const showActionBar = $derived(actionBar ?? DBState.db.showInputActionBar ?? true)
  const resolvedCommitMode = $derived(resolveInputCommitMode(commitMode, optimaizedInput))
  let copied = $state(false)
  let copiedTimer: ReturnType<typeof setTimeout> | null = null
  let draftValue = $state(untrack(() => value ?? ''))
  let dirty = $state(false)
  let composing = $state(false)
  let autoHeight = $state('auto')
  let containerRef: HTMLDivElement

  function commitDraft(nextValue = draftValue) {
    commitWriter.cancel()
    draftValue = nextValue
    dirty = false
    if (nextValue === value) return
    value = nextValue
    onInput()
    oncommit(nextValue)
  }
  const commitWriter = createDebouncedDraftWriter<string>(
    nextValue => {
      if (!composing) commitDraft(nextValue)
    },
    untrack(() => debounceMs),
  )

  function scheduleCommit() {
    if (composing) return
    if (resolvedCommitMode === 'input') commitDraft()
    else if (resolvedCommitMode === 'debounce') commitWriter.schedule(draftValue)
  }

  function revertDraft() {
    commitWriter.cancel()
    draftValue = value ?? ''
    dirty = false
    ondraft(draftValue)
  }

  function handleBlur() {
    if (resolvedCommitMode !== 'input') commitDraft()
  }
  const labelText = (element: Element | null) => {
    const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    return text.length <= 120 ? text : ''
  }
  const inferPopupTitle = () => {
    if (popupTitle.trim()) return popupTitle.trim()
    const disclosureLabel = containerRef
      ?.closest('[data-disclosure-field]')
      ?.querySelector(':scope > [data-disclosure-label]')
    const disclosureTitle = labelText(disclosureLabel)
    if (disclosureTitle) return disclosureTitle
    if (textareaRef?.labels?.length) {
      const associatedTitle = labelText(textareaRef.labels[0])
      if (associatedTitle) return associatedTitle
    }
    let current: Element | null = containerRef
    for (let depth = 0; current && depth < 3; depth += 1) {
      const previous = current.previousElementSibling
      if (previous) {
        const directLabel = previous.matches('label, span, h1, h2, h3, h4')
          ? previous
          : previous.querySelector(':scope > label, :scope > span, :scope > h1, :scope > h2, :scope > h3, :scope > h4')
        const inferredTitle = labelText(directLabel)
        if (inferredTitle) return inferredTitle
      }
      current = current.parentElement
    }
    return ''
  }
  autoSizeTextarea({
    element: () => textareaRef,
    text: () => draftValue,
    enabled: () => autoResize,
    onResize: height => {
      autoHeight = `${height}px`
    },
  })
  $effect(() => {
    const externalValue = value ?? ''
    if (!dirty && externalValue !== draftValue) {
      draftValue = externalValue
      ondraft(draftValue)
    }
  })
  const openPopupEditor = () => {
    showPopupEditor({
      value: draftValue,
      title: inferPopupTitle(),
      imageTags,
      onCommit: nextValue => {
        draftValue = nextValue
        dirty = draftValue !== value
        ondraft(draftValue)
        commitDraft(nextValue)
        return true
      },
    })
  }
  const copyValue = async () => {
    const text = draftValue ?? ''
    try {
      await copyText(text)
      copied = true
      if (copiedTimer) clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => {
        copied = false
      }, 1500)
    } catch {}
  }
  const resetValue = async () => {
    if (await alertConfirm(language.clearInputConfirm)) {
      draftValue = ''
      dirty = draftValue !== value
      ondraft(draftValue)
      commitDraft()
    }
  }
  onDestroy(() => {
    if (copiedTimer) clearTimeout(copiedTimer)
    if (dirty) commitDraft()
    else commitWriter.cancel()
  })
</script>

{#snippet defaultActionBarContent()}
  <IconButton title={language.copy} onclick={copyValue}>
    {#if copied}
      <CheckIcon class="text-success" />
    {:else}
      <CopyIcon />
    {/if}
  </IconButton>
  {#if !readonly}
    <IconButton tone="destructive" title={language.reset} onclick={resetValue} icon={EraserIcon} />
    <IconButton title={language.chatInputPopupEditor} onclick={openPopupEditor} icon={Maximize2Icon} />
  {/if}
{/snippet}

<div
  bind:this={containerRef}
  class={[
    'risu-field risu-field-border risu-local-stack risu-local-stack-focus relative flex flex-col n-scroll rounded-md shadow-xs text-maintext focus-within:outline-hidden',
    { 'mt-4': margin === 'top', 'mb-4': margin === 'bottom', 'my-2': margin === 'both' },
    className,
    textareaTextClass(size),
    { 'w-full': fullwidth },
    heightClasses[height === 'default' ? 40 * textareaScale(DBState.db.textAreaSize) : height],
  ]}
  style={autoResize ? `${style};height:auto;min-height:0` : style || undefined}
>
  <div
    class={['relative min-h-0 w-full', { 'flex-1': !autoResize }]}
    style:height={autoResize ? autoHeight : undefined}
  >
    <textarea
      class={[
        'risu-layer-local-content w-full h-full bg-transparent resize-none absolute top-0 left-0',
        autoResize ? 'overflow-y-hidden' : 'overflow-y-auto',
        contentClassName,
        { 'risu-textarea-padding-x py-2': padding },
      ]}
      {autocomplete}
      {placeholder}
      {id}
      {readonly}
      {tabindex}
      bind:this={textareaRef}
      value={draftValue}
      {onfocus}
      onblur={handleBlur}
      oninput={e => {
        draftValue = e.currentTarget.value
        dirty = draftValue !== value
        ondraft(draftValue)
        scheduleCommit()
      }}
      onchange={() => {
        if (resolvedCommitMode !== 'input') commitDraft()
        onchange()
      }}
      onkeydown={e => {
        if (!composing && e.key === 'Escape' && dirty) {
          e.preventDefault()
          revertDraft()
        }
      }}
      oncompositionstart={() => (composing = true)}
      oncompositionend={e => {
        composing = false
        draftValue = e.currentTarget.value
        dirty = draftValue !== value
        ondraft(draftValue)
        scheduleCommit()
      }}
      {@attach onLongPress && longpress(onLongPress)}
      {@attach onPopupEditorRequest(openPopupEditor)}></textarea>
  </div>
  {#if showActionBar}
    <IconButtonGroup size="sm" className="risu-layer-local-control absolute bottom-0 right-0 px-1.5 py-1">
      {#if actionBarVariant === 'custom'}
        {@render customActionBar(copyValue, copied)}
      {:else}
        {@render defaultActionBarContent()}
      {/if}
    </IconButtonGroup>
  {/if}
</div>

{#if imageTags && !readonly && textareaRef}
  <ImageTagSuggestions
    target={textareaRef}
    getBundles={() => listImageTagBundles(DBState.db, DBState.db.characters?.[selIdState.selId])}
  />
{/if}

<style>
  .risu-textarea-padding-x {
    padding-inline: 0.625rem;
  }
</style>
