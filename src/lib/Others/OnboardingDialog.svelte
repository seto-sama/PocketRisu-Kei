<script lang="ts">
  import { CompassIcon } from '@lucide/svelte'
  import { untrack } from 'svelte'
  import { language } from 'src/lang'
  import Badge from '../UI/components/Badge.svelte'
  import Button from '../UI/components/Button.svelte'
  import ChoiceGroup from '../UI/components/ChoiceGroup.svelte'
  import Dialog from '../UI/components/Dialog.svelte'
  import EmptyState from '../UI/components/EmptyState.svelte'
  import Input from '../UI/components/Input.svelte'
  import OnboardingHtml from './OnboardingHtml.svelte'
  import { alertError } from 'src/ts/alert.svelte'
  import type { character as Character, Chat, OnboardingQuestion } from 'src/ts/storage/database.svelte'
  import type { ChatWorkingCopyTarget } from 'src/ts/storage/chatWorkingCopy'
  import {
    applyOnboardingAnswers,
    getActiveOnboarding,
    getOptionValue,
    isQuestionAnswered,
    parseMultipleValue,
    readFormAnswers,
    stringifyMultipleValue,
  } from 'src/ts/onboarding'

  interface Props {
    open?: boolean
    character: Character
    // Omit chat to preview the creator's draft.
    chat?: Chat
  }
  let { open = $bindable(false), character, chat }: Props = $props()
  const preview = $derived(!chat)
  const onboarding = $derived(preview ? character.onboarding : getActiveOnboarding(character))
  const questions = $derived(onboarding?.questions?.filter(q => q.varName) ?? [])

  const fullscreen = $derived(onboarding?.mode === 'html' && onboarding.fullCustomHTML)
  let customActions = $state(false)
  let answers: Record<string, string> = $state({})
  let htmlForm: ReturnType<typeof OnboardingHtml> | undefined = $state()
  let showRequiredError = $state(false)
  let submitting = $state(false)
  // Captured on open so switching chats cannot redirect the answers.
  let session = $state.raw<{ character: Character; html: string; target: ChatWorkingCopyTarget | null } | null>(null)
  const missingRequired = $derived(
    onboarding?.mode === 'form' && questions.some(q => q.required && !isQuestionAnswered(q, answers)),
  )
  $effect.pre(() => {
    if (!open) return
    untrack(() => {
      session = {
        character,
        html: onboarding?.html ?? '',
        target: chat?.id ? { characterId: character.chaId, chatId: chat.id } : null,
      }
      answers = chat && onboarding?.mode === 'form' ? readFormAnswers(character, chat, questions) : {}
      showRequiredError = false
    })
  })

  function choiceOptions(question: OnboardingQuestion) {
    const seen = new Set<string>()
    return question.options.flatMap(option => {
      const value = getOptionValue(option)
      if (!value || seen.has(value)) return []
      seen.add(value)
      return [{ value, label: option.label || value }]
    })
  }

  async function complete(formAnswers: Record<string, string> = {}) {
    const { target } = session
    submitting = true
    try {
      if (target) await applyOnboardingAnswers(target, htmlForm?.takePending() ?? formAnswers)
      open = false
    } catch (error) {
      alertError(error)
    } finally {
      submitting = false
    }
  }

  function finish() {
    if (missingRequired) {
      showRequiredError = true
      return
    }
    return complete(answers)
  }
</script>

<Dialog
  bind:open
  size="lg"
  {fullscreen}
  headerClass={fullscreen
    ? preview || !customActions
      ? 'absolute top-3 right-3 z-10 bg-darkbg rounded-md'
      : 'sr-only'
    : ''}
  closable={!fullscreen || preview || !customActions}
  contentClass={fullscreen ? 'p-0 gap-0' : ''}
  bodyClass={fullscreen ? 'flex-1' : ''}
  footer={fullscreen && customActions ? undefined : actions}
>
  {#snippet title()}
    <span class="flex min-w-0 items-center gap-2">
      <CompassIcon class="size-5 shrink-0" />
      <span class="truncate">{onboarding?.title || character.name || language.onboarding}</span>
      {#if preview}
        <Badge variant="secondary" size="sm">{language.preview}</Badge>
      {/if}
    </span>
  {/snippet}

  <div class="flex flex-col gap-5 break-any">
    {#if !onboarding}
      <EmptyState title={language.noData} layout="section" density="compact" />
    {:else if onboarding.mode === 'html'}
      {#key session}
        <OnboardingHtml
          bind:this={htmlForm}
          bind:customActions
          {...session}
          {fullscreen}
          onClose={() => {
            open = false
          }}
          onComplete={complete}
        />
      {/key}
    {:else}
      {#if onboarding.description}
        <p class="text-sm text-subtext whitespace-pre-wrap">{onboarding.description}</p>
      {/if}
      {#each questions as question (question.id)}
        <section class="flex flex-col gap-2">
          <div>
            <h3 class="text-sm font-semibold text-maintext">
              {question.title || question.varName}
              {#if question.required}
                <span class="text-danger">*</span>
              {/if}
            </h3>
            {#if question.description}
              <p class="mt-0.5 text-xs text-subtext whitespace-pre-wrap">{question.description}</p>
            {/if}
          </div>
          {#if question.type === 'text'}
            <Input
              size="sm"
              placeholder={question.placeholder ?? ''}
              value={answers[question.varName] ?? ''}
              oninput={e => {
                answers[question.varName] = (e.currentTarget as HTMLInputElement).value
              }}
            />
          {:else if question.type === 'multiple'}
            <ChoiceGroup
              mode="multiple"
              options={choiceOptions(question)}
              values={parseMultipleValue(answers[question.varName])}
              onValuesChange={values => {
                answers[question.varName] = stringifyMultipleValue(values)
              }}
            />
          {:else}
            <ChoiceGroup
              options={choiceOptions(question)}
              value={answers[question.varName] ?? ''}
              onValueChange={value => {
                answers[question.varName] = value
              }}
            />
          {/if}
          {#if showRequiredError && question.required && !isQuestionAnswered(question, answers)}
            <span class="text-xs text-danger">{language.onboardingRequiredMissing}</span>
          {/if}
        </section>
      {/each}
    {/if}
  </div>
</Dialog>
{#snippet actions()}
  <Button variant="outline" disabled={submitting} onclick={() => complete()}>{language.onboardingSkip}</Button>
  <Button variant="primary" disabled={submitting} onclick={finish}>{language.onboardingDone}</Button>
{/snippet}
