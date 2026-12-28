<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { alertError } from 'src/ts/alert.svelte'
  import type { character as Character } from 'src/ts/storage/database.svelte'
  import type { ChatWorkingCopyTarget } from 'src/ts/storage/chatWorkingCopy'
  import {
    applyOnboardingAnswers,
    onboardingVarNameAttr,
    onboardingVarValueAttr,
    parseMultipleValue,
    readOnboardingVar,
    stringifyMultipleValue,
  } from 'src/ts/onboarding'
  import { createOnboardingRender } from 'src/ts/onboardingRender.svelte'
  import { resolveTriggerOrigin } from 'src/ts/process/triggerOrigin'

  interface Props {
    html: string
    character: Character
    // Null previews the creator's draft, which saves nothing.
    target: ChatWorkingCopyTarget | null
    fullscreen?: boolean
    customActions?: boolean
    onClose: () => void
    onComplete: () => void
  }
  let {
    html,
    character,
    target,
    fullscreen = false,
    customActions = $bindable(false),
    onClose,
    onComplete,
  }: Props = $props()

  const chat = $derived(target ? resolveTriggerOrigin(target)?.chat : undefined)
  const rendered = createOnboardingRender({ html: () => html, character: () => character, chat: () => chat })
  let bindings: Record<string, HTMLElement[]>
  let pending: Record<string, string> = Object.create(null)

  function render(container: HTMLDivElement) {
    const html = rendered.html
    if (html === null) return
    // Restore bound controls before :checked styles can animate from the card's defaults.
    const template = document.createElement('template')
    template.innerHTML = html
    const root = template.content
    customActions = !!root.querySelector(
      '[risu-onboarding-action="done" i],[risu-onboarding-action="skip" i],[risu-onboarding-action="close" i]',
    )
    bindings = Object.create(null)
    for (const el of root.querySelectorAll<HTMLElement>(`[${onboardingVarNameAttr}]`)) {
      const varName = el.getAttribute(onboardingVarNameAttr)
      ;(bindings[varName] ??= []).push(el)
    }
    untrack(() => {
      for (const varName in bindings) syncElements(varName)
    })
    container.replaceChildren(root)
  }

  function isFormControl(el: Element): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
    return el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement
  }

  function currentValue(varName: string): string | undefined {
    return pending[varName] ?? (chat && readOnboardingVar(character, chat, varName))
  }

  function isCheckable(el: Element): el is HTMLInputElement & { type: 'radio' | 'checkbox' } {
    return el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')
  }

  function checkedValue(input: HTMLInputElement) {
    return input.getAttribute(onboardingVarValueAttr) ?? (input.type === 'checkbox' ? '1' : input.value)
  }

  function syncElements(varName: string, fillInputs = true) {
    const current = currentValue(varName)
    for (const el of bindings[varName] ?? []) {
      if (isFormControl(el)) {
        if (!fillInputs || current === undefined) continue
        if (isCheckable(el)) el.checked = current === checkedValue(el)
        else el.value = current
        continue
      }
      const value = el.getAttribute(onboardingVarValueAttr) ?? ''
      const selected =
        el.getAttribute('risu-change-var-mode') === 'toggle'
          ? parseMultipleValue(current).includes(value)
          : current === value
      el.classList.toggle('x-risu-selected', selected)
    }
  }

  export function takePending() {
    const values = pending
    pending = Object.create(null)
    return values
  }

  function commit() {
    for (const varName in pending) syncElements(varName)
    if (target) void applyOnboardingAnswers(target, takePending(), false).catch(alertError)
  }
  onDestroy(commit)

  // Blurring a field can replace the HTML under a pressed choice. Let the click commit both.
  let press: 'down' | 'changed' | undefined
  function releasePress() {
    if (press === 'changed') setTimeout(commit)
    press = undefined
  }

  function onclick(e: MouseEvent) {
    const element = e.target as Element
    const choice = element.closest(`[${onboardingVarNameAttr}]`)
    const action = element.closest('[risu-onboarding-action]')?.getAttribute('risu-onboarding-action')?.toLowerCase()
    const completes = action === 'done' || action === 'skip'
    const varName = choice?.getAttribute(onboardingVarNameAttr)
    if (varName && !isFormControl(choice)) {
      e.preventDefault()
      let value = choice.getAttribute(onboardingVarValueAttr) ?? ''
      if (choice.getAttribute('risu-change-var-mode') === 'toggle') {
        const values = parseMultipleValue(currentValue(varName))
        value = stringifyMultipleValue(values.includes(value) ? values.filter(v => v !== value) : [...values, value])
      }
      pending[varName] = value
      if (!completes) commit()
    }
    if (!action) return
    e.preventDefault()
    if (action === 'close') onClose()
    if (completes) onComplete()
  }

  function oninput(e: Event) {
    const control = e.target as Element
    const varName = control.getAttribute(onboardingVarNameAttr)
    if (!varName || !isFormControl(control)) return
    if (isCheckable(control)) {
      if (control.type === 'radio' && !control.checked) return
      pending[varName] = control.checked ? checkedValue(control) : '0'
    } else {
      pending[varName] = control.value
    }
    syncElements(varName, false)
    if (e.type !== 'change') return
    if (press) press = 'changed'
    else setTimeout(commit)
  }
</script>

<svelte:window
  onpointerdowncapture={() => (press = 'down')}
  onpointerupcapture={releasePress}
  onpointercancelcapture={releasePress}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="chattext {fullscreen ? 'min-h-dvh' : 'prose max-w-full'} wrap-break-word risu-rich-text text-maintext"
  {@attach render}
  {onclick}
  {oninput}
  onchange={oninput}
  onsubmit={e => e.preventDefault()}
></div>
