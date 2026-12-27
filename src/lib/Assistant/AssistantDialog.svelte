<script lang="ts">
  import { tick, untrack } from 'svelte'
  import {
    BotIcon,
    FileTextIcon,
    GitBranchIcon,
    PaperclipIcon,
    XIcon,
    ListIcon,
    LoaderCircleIcon,
    PencilIcon,
    RefreshCwIcon,
    SearchIcon,
    SendIcon,
    SquareIcon,
    Trash2Icon,
  } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { formatTimestamp } from 'src/ts/util/dateTime'
  import {
    alertConfirm,
    alertRequestData,
    notifyError,
    notifyInfo,
    notifyWarning,
    requestDiagnosticsTabs,
  } from 'src/ts/alert.svelte'
  import { copyText } from 'src/ts/clipboard/keiClipboard.svelte'
  import { resolveRequestDiagnosticContext } from 'src/ts/requestDiagnostics'
  import TranslationDialog from '../ChatScreens/TranslationDialog.svelte'
  import ModelPresetList from '../UI/ModelPresetList.svelte'
  import { createIncrementalList } from '../UI/incrementalList.svelte'
  import { getCurrentCharacter, getCurrentChat } from 'src/ts/storage/database.svelte'
  import { changeChar } from 'src/ts/characters'
  import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
  import { ensureChatHydrated } from 'src/ts/storage/chatStorage'
  import { DBState, overlayState, messageScroll, settingsMenu, uiState } from 'src/ts/stores.svelte'
  import { autoSizeTextarea } from 'src/ts/gui/autoSizeTextarea.svelte'
  import { completionContent } from 'src/ts/gui/completionContent'
  import { registerTextEntryEscapeHandler } from 'src/ts/gui/escapeKey'
  import {
    mentionChoices,
    mentionedItems,
    mentionLabel,
    mentionText,
    resolveMentions,
    type Mention,
  } from 'src/ts/assistant/mentions'
  import { isSendKey } from 'src/ts/gui/sendKey'
  import { parseMarkdownSafe } from 'src/ts/parser/htmlSanitize'
  import { selectFileByDom } from 'src/ts/util'
  import Alert from '../UI/components/Alert.svelte'
  import Button from '../UI/components/Button.svelte'
  import ChoiceGroup from '../UI/components/ChoiceGroup.svelte'
  import IconButton from '../UI/components/IconButton.svelte'
  import Input from '../UI/components/Input.svelte'
  import Help, { helpTooltipClass } from '../Others/Help.svelte'
  import Select from '../UI/components/Select.svelte'
  import SelectOption from '../UI/components/SelectOption.svelte'
  import AssistantImage from './AssistantImage.svelte'
  import AssistantProposal from './AssistantProposal.svelte'
  import AssistantUsage from './AssistantUsage.svelte'
  import AssistantWindow from './AssistantWindow.svelte'
  import {
    assistantState,
    branchSession,
    canApply,
    canRevert,
    updateProposals,
    completeLogin,
    deleteSession,
    needsOpenCard,
    noteFocusedSetting,
    openSessions,
    readAttachment,
    MAX_ATTACHMENTS,
    MAX_QUESTION_CHARS,
    type PendingAttachment,
    type Turn,
    logout,
    refreshStatus,
    refreshModels,
    regenerate,
    resetConversation,
    resumeSession,
    selectProvider,
    sendTurn,
    sentFiles,
    startLogin,
    stopTurn,
  } from 'src/ts/assistant/assistantClient.svelte'
  import type { SessionInfo } from 'src/ts/assistant/sessions'
  import type { Proposal } from 'src/ts/assistant/types'

  let loginUrl = $state('')
  let callbackUrl = $state('')
  const providerOptions = [
    { value: 'codex', label: 'ChatGPT' },
    { value: 'api', label: 'API' },
  ]
  const status = $derived(assistantState.status)
  const codex = $derived(assistantState.provider === 'codex')
  const fallbackModel = $derived(assistantState.models[0]?.id ?? 'gpt-5.4')
  const modelId = $derived(DBState.db.assistantModel?.trim() || fallbackModel)
  const listedModel = $derived(assistantState.models.find(model => model.id === modelId))
  let manual = $state(false)
  const manualModel = $derived(manual || !listedModel)
  const preset = $derived(codex ? undefined : assistantState.preset)
  const ready = $derived(codex ? !!status?.connected : !!preset)
  const busy = $derived(assistantState.streaming || assistantState.loading)
  const providerName = $derived(providerOptions.find(option => option.value === assistantState.provider).label)
  const modelName = $derived(
    ready ? `${providerName} · ${codex ? (listedModel?.name ?? modelId) : preset.name}` : providerName,
  )

  function toggleModelInput() {
    manual = !manualModel
    if (!manual && !listedModel) DBState.db.assistantModel = fallbackModel
  }

  // Typing here moves focus away from the settings, so the last row the user touched is kept for context.
  $effect(() => {
    const remember = (event: FocusEvent) => {
      const row = (event.target as Element | null)?.closest?.('.rs-setting-cont [data-setting-id]')
      if (row) noteFocusedSetting(row.getAttribute('data-setting-id'))
    }
    document.addEventListener('focusin', remember)
    return () => document.removeEventListener('focusin', remember)
  })
  $effect(() => {
    // Any page or tab switch leaves the remembered row behind.
    void [uiState.settingsOpen, ...Object.values(settingsMenu)]
    noteFocusedSetting(null)
  })
  const characterId = $derived(getCurrentCharacter()?.chaId)
  const characterName = (id: string) => DBState.db.characters.find(card => card.chaId === id)?.name

  // Waits for the room, since loading it puts its saved toggles over the live ones.
  async function openCard(id: string) {
    if (!changeChar(id)) return false
    const card = getCurrentCharacter()
    const chat = await ensureChatHydrated(card, getChatPage(card)).catch((): null => null)
    await tick()
    return !!chat
  }

  // A proposal goes to the card it was made for, so ask first when that is not the open one.
  async function allowOn(turn: Turn, changes: Proposal[], undo = false) {
    const card = DBState.db.characters.find(card => card.chaId === turn.characterId)
    if (!card || card.chaId === characterId) return true
    if (changes.some(needsOpenCard)) {
      return (await alertConfirm(language.assistant.confirmOpenCharacter(card.name, undo))) && openCard(card.chaId)
    }
    return undo || alertConfirm(language.assistant.confirmOtherCharacter(card.name))
  }

  async function review(turn: Turn, changes: Proposal[], action: 'apply' | 'revert') {
    if (await allowOn(turn, changes, action === 'revert')) await updateProposals(changes, action, turn.characterId)
  }

  const emptyDraft = () => ({ question: '', attachments: [] as PendingAttachment[], mentions: [] as Mention[] })
  const drafts = $state({ codex: emptyDraft(), api: emptyDraft() })
  const draft = $derived(drafts[assistantState.provider])
  const attachments = $derived(draft.attachments)
  let translationInput = $state<string>()
  const actionLabels = $derived({
    summarize: language.hypaV3Modal.manualSummarize,
    translate: language.translate,
    copy: language.requestDiagnostics.raw + ' · ' + language.copy,
    jump: language.goToChat,
    overview: language.requestDiagnostics.title,
    prompt: language.requestDiagnostics.prompt,
    requestLog: language.requestDiagnostics.requestLog,
  })

  async function openMessageAction({ action, start, end, matches }: Turn['actions'][number]) {
    const chat = getCurrentChat()
    if (!matches(chat, DBState.db)) return notifyWarning(language.assistant.stale)
    if (action === 'copy' || action === 'translate') {
      const text = chat.message
        .slice(start, end + 1)
        .map(message => message.data)
        .join('\n\n')
      if (action === 'translate') translationInput = text
      else {
        try {
          await copyText(text)
          notifyInfo(language.copied)
        } catch (error) {
          notifyError(error)
        }
      }
      return
    }
    const message = chat.message[start]
    if (action === 'jump') {
      messageScroll.target = { index: start, characterId, chatId: chat.id, messageId: message.chatId }
      overlayState.assistantOpen = false
    } else if (action === 'summarize') {
      overlayState.manualSummaryRange = { start, end }
      overlayState.hypaV3ModalOpen = true
    } else {
      const { generationInfo } = resolveRequestDiagnosticContext(message)
      alertRequestData({ genInfo: generationInfo, idx: start, initialTab: requestDiagnosticsTabs[action] })
    }
  }
  const canSend = $derived(ready && !busy && !!draft.question.trim())

  $effect(() => {
    if (!overlayState.assistantOpen) return
    void refreshStatus()
    untrack(() => void openSessions())
  })

  // The loopback listener may finish sign-in on its own when the browser runs on the server.
  $effect(() => {
    if (!overlayState.assistantOpen || !loginUrl || status?.connected) return
    const timer = setInterval(() => void refreshStatus(), 2000)
    return () => clearInterval(timer)
  })

  // Drop the link once the attempt is finished or expired so a fresh sign-in can start.
  $effect(() => {
    if (status && (status.connected || !status.pendingLogin)) loginUrl = ''
  })

  async function beginSignIn(legacy: boolean) {
    callbackUrl = ''
    const result = await startLogin(legacy)
    if (!result) return
    await refreshStatus()
    loginUrl = result.authorizeUrl
  }

  async function finishSignIn() {
    await completeLogin(callbackUrl)
    if (assistantState.status?.connected) {
      loginUrl = ''
      callbackUrl = ''
    }
  }

  let transcript = $state<HTMLDivElement>()
  $effect.pre(() => {
    const last = assistantState.turns.at(-1)
    if (!transcript || !last) return
    const node = transcript
    const starting = !last.shown && !last.reads?.length
    if (starting || node.scrollHeight - node.scrollTop - node.clientHeight < 48) {
      void tick().then(() => {
        node.scrollTop = node.scrollHeight
      })
    }
  })

  let input = $state<HTMLTextAreaElement>()
  let inputHeight = $state('auto')
  let inputOverflow = $state(false)
  autoSizeTextarea({
    element: () => input,
    text: () => draft.question,
    maxHeight: () => window.innerHeight * 0.25,
    onResize: (height, overflow) => {
      inputHeight = height + 'px'
      inputOverflow = overflow
    },
  })

  function exceedsQuestionLimit({ question, attachments }: typeof draft, added = '') {
    const size = attachments.reduce((total, file) => total + (file.text?.length ?? 0), question.length)
    if (size + added.length <= MAX_QUESTION_CHARS) return false
    assistantState.error = language.assistant.questionTooLong(MAX_QUESTION_CHARS)
    return true
  }

  async function attach(files: Iterable<File>) {
    const target = draft
    for (const file of files) {
      try {
        const attachment = await readAttachment(file)
        if (target !== draft) return
        if (target.attachments.length >= MAX_ATTACHMENTS) {
          assistantState.error = language.assistant.attachmentLimit(MAX_ATTACHMENTS)
          return
        }
        if (!exceedsQuestionLimit(target, attachment.text)) target.attachments.push(attachment)
      } catch (error) {
        assistantState.error = error instanceof Error ? error.message : String(error)
      }
    }
  }
  function onpaste(event: ClipboardEvent) {
    const files = [...(event.clipboardData?.files ?? [])]
    if (!files.length) return
    event.preventDefault()
    void attach(files)
  }

  async function newSession() {
    const turns = assistantState.turns
    if (!(await alertConfirm(language.assistant.confirmNewSession))) return
    if (turns !== assistantState.turns) return
    resetConversation()
    drafts[assistantState.provider] = emptyDraft()
    assistantState.error = ''
  }

  const pastSessions = $derived(assistantState.history[assistantState.provider])

  async function removeSession(past: SessionInfo) {
    if (await alertConfirm(language.assistant.confirmDeleteSession)) await deleteSession(past)
  }

  const listId = $props.id()
  let caret = $state(0)
  let selected = $state(-1)
  const query = $derived(
    codex && caret ? draft.question.slice(0, caret).match(/(?:^|[^\p{L}\p{N}_@\\])@([^@\n]*)$/u)?.[1] : undefined,
  )
  const choices = $derived(mentionChoices())
  const mentionList = createIncrementalList({ pageSize: 50, getRoot: node => node.parentElement })
  const needle = $derived(query?.toLowerCase())
  const matches = $derived(
    needle === undefined ? [] : choices.filter(item => item.label.toLowerCase().includes(needle)),
  )
  const visibleMatches = $derived(mentionList.slice(matches))

  function suggest() {
    mentionList.reset()
    caret = input.selectionStart === input.selectionEnd ? input.selectionEnd : 0
    selected = -1
  }

  function dismiss() {
    const open = matches.length > 0
    caret = 0
    return open
  }

  $effect(() => {
    if (input) return registerTextEntryEscapeHandler(input, dismiss)
  })

  function pick(item: Mention) {
    if (assistantState.error === language.assistant.staleMention) assistantState.error = ''
    const text = mentionText(item)
    draft.mentions = [...draft.mentions.filter(old => mentionText(old) !== text), item]
    input.setRangeText(text + ' ', caret - query.length - 1, caret, 'end')
    draft.question = input.value
    dismiss()
    input.focus()
  }

  function send() {
    if (!canSend) return
    const { question, attachments: files, mentions } = draft
    const message =
      codex && question.includes('@')
        ? resolveMentions(question, choices, mentions)
        : { shown: question, sent: question }
    if (!message) {
      assistantState.error = language.assistant.staleMention
      return
    }
    if (exceedsQuestionLimit({ ...draft, question: message.sent })) return
    dismiss()
    drafts[assistantState.provider] = emptyDraft()
    void sendTurn(message, modelId, files)
  }

  async function continueFrom(at: number, action: 'regenerate' | 'branch') {
    const { session } = assistantState
    const next = session.turns.slice(at).find(turn => turn.role === 'user')
    if (action === 'branch' && next) {
      const replacesDraft = !!draft.question.trim() || attachments.length > 0
      if (!(await alertConfirm(language.assistant.confirmBranch(replacesDraft)))) return
      if (session !== assistantState.session || busy) return
    }
    const files = next ? sentFiles(next) : []
    const kept = files.filter(file => file.image || file.text !== undefined)
    const expired = kept.length < files.length
    if (next) assistantState.error = expired ? language.assistant.attachmentExpired : ''
    if (action === 'regenerate') {
      if (expired) return
      void regenerate(modelId, at)
    } else {
      branchSession(at)
      if (next) {
        drafts[assistantState.provider] = {
          question: next.shown,
          attachments: kept,
          mentions: next.mentionTargets ? mentionedItems(choices, next.mentionTargets) : [],
        }
      }
    }
    if (assistantState.session !== session) notifyInfo(language.assistant.branched)
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return
    if (matches.length) {
      const { key } = event
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault()
        const count = visibleMatches.length
        selected = key === 'ArrowDown' ? (selected + 1) % count : (selected <= 0 ? count : selected) - 1
        document.getElementById(`${listId}-${selected}`)?.scrollIntoView({ block: 'nearest' })
        return
      }
      const enter = key === 'Enter' && !event.ctrlKey && !event.metaKey
      // Enter on a complete name keeps all matches unless the user picked one.
      const exact =
        enter && !matches[selected] && matches.some(item => mentionLabel(item, query).toLowerCase() === needle)
      if (!event.shiftKey && (key === 'Tab' || (enter && !exact))) {
        event.preventDefault()
        pick(matches[selected] ?? matches[0])
        return
      }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) dismiss()
    }
    if (!isSendKey(event)) return
    event.preventDefault()
    send()
  }
</script>

<AssistantWindow
  bind:open={overlayState.assistantOpen}
  fullscreen={overlayState.assistantFullscreen}
  {modelName}
  onNewSession={assistantState.turns.length ? newSession : undefined}
>
  {#snippet usage()}
    {#if assistantState.usage.length}<AssistantUsage usage={assistantState.usage} />{/if}
  {/snippet}
  {#snippet settings()}
    <div class="flex flex-col gap-2">
      <h3 class="font-medium">
        {language.provider}<Help key="assistantProvider" name={language.provider} />
      </h3>
      <ChoiceGroup
        variant="segment"
        fullWidth
        size="md"
        value={assistantState.provider}
        options={providerOptions}
        disabled={busy}
        onValueChange={next => selectProvider(next as typeof assistantState.provider)}
      />
    </div>
    <div class="flex flex-col gap-2 border-t border-darkborderc pt-4">
      <h3 class="font-medium">{language.assistant.account}</h3>
      {#if !status}
        <LoaderCircleIcon class="size-5 animate-spin text-primary" />
      {:else if status.connected}
        <div class="flex items-center gap-2">
          <span class="min-w-0 flex-1 truncate text-subtext">
            {status.email ? language.assistant.signedInAs(status.email) : language.assistant.signedIn}
          </span>
          <Button variant="outline" disabled={busy} onclick={logout}>{language.assistant.signOut}</Button>
        </div>
        {#if !status.planUsage}
          <Alert variant="warning" className="px-3 py-2 text-xs">{language.assistant.noPlanUsage}</Alert>
        {/if}
      {:else}
        <!-- Legacy stays primary while the ChatGPT sign-in fails to read the granted plan permission upstream. -->
        <div class="flex flex-wrap gap-2">
          <Button className="flex-1" variant="primary" onclick={() => beginSignIn(true)}>
            {language.assistant.signInLegacy}
          </Button>
          <Button className="flex-1" variant="outline" onclick={() => beginSignIn(false)}>
            {language.assistant.signIn}
          </Button>
        </div>
        {#if loginUrl}
          <div class="flex w-full flex-col gap-2 rounded-lg border border-darkborderc p-3 text-left">
            <a class="text-primary underline" href={loginUrl} target="_blank" rel="noopener noreferrer">
              1. {language.assistant.openSignIn}
            </a>
            <p class="text-subtext">2. {language.assistant.signInHint}</p>
            <Input bind:value={callbackUrl} fullwidth placeholder={status.pendingLogin?.redirectUri + '?code=…'} />
            <Button variant="primary" disabled={!callbackUrl.trim()} onclick={finishSignIn}>
              {language.assistant.finishSignIn}
            </Button>
          </div>
        {/if}
      {/if}
    </div>
    {#if status?.connected}
      <div class="flex flex-col gap-2 border-t border-darkborderc pt-4">
        <h3 class="font-medium">{language.assistant.codexModel}</h3>
        <div class="flex items-center gap-1">
          {#if manualModel}
            <Input
              className="min-w-0 flex-1"
              bind:value={DBState.db.assistantModel}
              disabled={busy}
              aria-label={language.assistant.modelId}
              placeholder={fallbackModel}
            />
          {:else}
            <Select
              bind:value={() => modelId, value => (DBState.db.assistantModel = value)}
              className="min-w-0 flex-1"
              disabled={busy}
            >
              {#each assistantState.models as model (model.id)}
                <SelectOption value={model.id}>{model.name}</SelectOption>
              {/each}
            </Select>
          {/if}
          {#if assistantState.models.length}
            <IconButton
              icon={manualModel ? ListIcon : PencilIcon}
              title={manualModel ? language.assistant.modelList : language.assistant.modelId}
              disabled={busy}
              onclick={toggleModelInput}
            />
          {/if}
          <IconButton
            icon={RefreshCwIcon}
            title={language.assistant.retryModels}
            disabled={busy}
            onclick={() => refreshModels()}
          />
        </div>
        {#if !assistantState.models.length}
          <p class="text-xs text-subtext">{language.assistant.noModels(fallbackModel)}</p>
        {/if}
      </div>
    {/if}
    <div class="flex flex-col gap-2 border-t border-darkborderc pt-4">
      <h3 class="font-medium">{language.assistant.apiModel}</h3>
      <ModelPresetList
        warnIfEmpty
        disabled={busy}
        value={DBState.db.assistantModelPresetId}
        onChange={id => (DBState.db.assistantModelPresetId = id)}
      />
    </div>
    {@render errorMessage()}
  {/snippet}
  {#snippet history(close)}
    {#each pastSessions as past (past.id)}
      <div class="flex items-center gap-1 rounded-md border border-darkborderc">
        <button
          type="button"
          class="flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-darkbutton disabled:opacity-50"
          disabled={busy}
          onclick={() => {
            resumeSession(past)
            close()
          }}
        >
          <span class="line-clamp-2 break-keep break-words text-maintext">{past.title}</span>
          <span class="text-xs text-subtext">
            {[characterName(past.characterId), formatTimestamp(past.savedAt)].filter(Boolean).join(' · ')}
          </span>
        </button>
        <IconButton
          className="mr-1 shrink-0"
          tone="destructive"
          icon={Trash2Icon}
          title={language.assistant.deleteSession}
          onclick={() => removeSession(past)}
        />
      </div>
    {:else}
      <p class="m-auto max-w-72 text-center break-keep text-subtext">{language.assistant.noPreviousSessions}</p>
    {/each}
  {/snippet}
  {#snippet children(openSettings)}
    {#if !ready}
      <div class="m-auto flex max-w-72 flex-col items-center gap-3 p-3 text-center text-sm break-keep text-subtext">
        {#if codex && !status && !assistantState.error}
          <LoaderCircleIcon class="size-6 animate-spin text-primary" />
        {:else}
          <BotIcon size={32} />
          <p>{language.assistant.chooseProvider}</p>
          <Button variant="outline" onclick={openSettings}>{language.assistant.settings}</Button>
        {/if}
      </div>
    {:else}
      <div
        bind:this={transcript}
        class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-3 py-2 text-sm text-textcolor"
      >
        {#if !assistantState.turns.length}
          <div class="m-auto flex max-w-72 flex-col items-center gap-3 break-keep text-subtext">
            <BotIcon size={32} />
            <div class="text-xs leading-relaxed {helpTooltipClass}">
              <!-- eslint-disable-next-line svelte/no-at-html-tags -- parseMarkdownSafe sanitizes the help text -->
              {@html parseMarkdownSafe(language.help.assistantProvider)}
            </div>
          </div>
        {/if}
        {#each assistantState.turns as turn, index (index)}
          {#if turn.summary}
            <details class="rounded-md border border-dashed border-darkborderc px-3 py-1.5 text-xs text-subtext">
              <summary class="cursor-pointer select-none">{language.assistant.summary}</summary>
              <p class="mt-1 whitespace-pre-wrap break-words">{turn.shown}</p>
            </details>
          {:else if turn.role === 'user'}
            <div
              class="ml-10 self-end whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-darkbutton px-3 py-2"
            >
              {turn.shown}
              {#if turn.attachments?.length}
                <div class="mt-1.5 flex flex-wrap gap-1.5">
                  {#each turn.attachments as file, index (index)}
                    {#if file.thumb}
                      <img class="size-16 rounded object-cover" src={file.thumb} alt={file.name} title={file.name} />
                    {:else}
                      <span class="flex items-center gap-1 text-xs text-subtext">
                        <FileTextIcon size={12} />{file.name}
                      </span>
                    {/if}
                  {/each}
                </div>
              {/if}
            </div>
          {:else}
            {@const latest = index === assistantState.turns.length - 1}
            {@const applicable = turn.proposals?.filter(canApply) ?? []}
            {@const reversible = turn.proposals?.filter(canRevert) ?? []}
            <div class="min-w-0">
              {#if turn.reads?.length}
                <details class="mb-1 text-xs text-subtext">
                  <summary class="flex cursor-pointer list-none items-center gap-1 select-none">
                    <SearchIcon size={12} />{language.assistant.reads(turn.reads.length)}
                  </summary>
                  <div class="mt-1 flex flex-wrap gap-1">
                    {#each turn.reads as section, readIndex (readIndex)}
                      <code class="rounded bg-darkbutton px-1.5 py-0.5">{section}</code>
                    {/each}
                  </div>
                </details>
              {/if}
              {#if turn.shown}
                <div
                  class="assistant-reply chattext prose max-w-full wrap-break-word risu-rich-text text-sm text-maintext"
                >
                  <!-- eslint-disable-next-line svelte/no-at-html-tags -- parseMarkdownSafe sanitizes the reply -->
                  {@html parseMarkdownSafe(turn.shown)}
                </div>
              {/if}
              <!-- Text arrives per tool round, so the reply can pause mid-way while tools run. -->
              {#if assistantState.streaming && latest}
                <LoaderCircleIcon class="mt-1 size-4 animate-spin text-primary" />
              {/if}
              {#each turn.actions ?? [] as item (item)}
                {#if item.matches}
                  <Button
                    size="xs"
                    variant="outline"
                    className="mt-2 mr-2"
                    disabled={busy}
                    onclick={() => openMessageAction(item)}
                  >
                    {actionLabels[item.action]} · #{item.start}{item.end === item.start ? '' : '–#' + item.end}
                  </Button>
                {/if}
              {/each}
              {#each turn.proposals ?? [] as change, changeIndex (changeIndex)}
                <AssistantProposal {change} toggle={checked => review(turn, [change], checked ? 'apply' : 'revert')} />
              {/each}
              {#each turn.images ?? [] as image, imageIndex (imageIndex)}
                <AssistantImage {image} characterId={turn.characterId} allow={() => allowOn(turn, [])} />
              {/each}
              {#if applicable.length > 1 || reversible.length > 1}
                <div class="mt-2 flex justify-end gap-2">
                  {#if reversible.length > 1}
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={assistantState.streaming}
                      onclick={() => review(turn, reversible, 'revert')}
                    >
                      {language.assistant.revertAll}
                    </Button>
                  {/if}
                  {#if applicable.length > 1}
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={assistantState.streaming}
                      onclick={() => review(turn, applicable, 'apply')}
                    >
                      {language.assistant.applyAll}
                    </Button>
                  {/if}
                </div>
              {/if}
              {#if turn.error}<p class="mt-1 text-xs text-danger">{turn.error}</p>{/if}
              {#if turn.unknown?.length}
                <p class="mt-1 text-xs text-warning">
                  {language.assistant.unknownPlaceholders(turn.unknown.join(', '))}
                </p>
              {/if}
              {#if !assistantState.streaming || !latest}
                <div class="mt-1 flex gap-1">
                  {#if latest && assistantState.turns[index - 1]?.role === 'user'}
                    <IconButton
                      size="sm"
                      icon={RefreshCwIcon}
                      title={language.reroll}
                      disabled={busy}
                      onclick={() => continueFrom(index - 1, 'regenerate')}
                    />
                  {/if}
                  <IconButton
                    size="sm"
                    icon={GitBranchIcon}
                    title={language.branch}
                    disabled={busy}
                    onclick={() => continueFrom(index + 1, 'branch')}
                  />
                </div>
              {/if}
            </div>
          {/if}
        {/each}
      </div>
    {/if}

    {@render errorMessage()}
    {#if ready}
      <div class="shrink-0 p-3 pt-1">
        {#if attachments.length}
          <div class="mb-1.5 flex flex-wrap gap-1.5">
            {#each attachments as file, index (index)}
              <span
                class="flex max-w-48 items-center gap-1 rounded-md border border-darkborderc bg-darkbutton/40 py-0.5 pr-0.5 pl-1.5 text-xs"
              >
                {#if file.thumb}<img class="size-5 rounded object-cover" src={file.thumb} alt="" />{/if}
                <span class="truncate">{file.name}</span>
                <IconButton
                  icon={XIcon}
                  size="xs"
                  title={language.assistant.removeAttachment}
                  onclick={() => attachments.splice(index, 1)}
                />
              </span>
            {/each}
          </div>
        {/if}
        <div
          class="relative flex items-end gap-1 rounded-md border border-darkborderc bg-darkbutton/40 py-1 pr-1 pl-1 focus-within:border-primary"
        >
          {#if matches.length}
            <div
              class="risu-completion-list absolute bottom-full left-0 mb-1 max-h-[30dvh]"
              style:--risu-completion-width="100%"
            >
              <div id={listId} role="listbox" aria-label={language.assistant.mentions} class="risu-completion-scroll">
                {#each visibleMatches as item, i (item.prefix)}
                  <button
                    id={`${listId}-${i}`}
                    type="button"
                    role="option"
                    aria-selected={selected === i}
                    aria-label={item.label + ' · ' + item.detail}
                    tabindex={-1}
                    class="risu-completion-option"
                    onpointerdown={event => event.preventDefault()}
                    onclick={() => pick(item)}
                  >
                    <span {@attach completionContent(item)}></span>
                  </button>
                {/each}
                {#if visibleMatches.length < matches.length}
                  <div {@attach mentionList.observeSentinel(matches.length)} class="h-px" aria-hidden="true"></div>
                {/if}
              </div>
            </div>
          {/if}
          <div class="flex h-8 shrink-0 items-center">
            <IconButton
              icon={PaperclipIcon}
              title={language.assistant.attach}
              disabled={attachments.length >= MAX_ATTACHMENTS}
              data-file-picker
              onclick={async () => attach(await selectFileByDom(['*'], 'multiple'))}
            />
          </div>
          <textarea
            bind:this={input}
            bind:value={draft.question}
            oninput={suggest}
            onpointerdown={dismiss}
            onblur={dismiss}
            aria-autocomplete={codex ? 'list' : undefined}
            aria-controls={matches.length ? listId : undefined}
            aria-activedescendant={matches[selected] ? `${listId}-${selected}` : undefined}
            {onkeydown}
            {onpaste}
            rows="1"
            class="min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm text-maintext outline-hidden"
            class:overflow-y-auto={inputOverflow}
            class:overflow-y-hidden={!inputOverflow}
            style:height={inputHeight}
            placeholder={codex && characterId
              ? language.assistant.mentionPlaceholder
              : language.assistant.questionPlaceholder}></textarea>
          <!-- Same height as one text line, so the button stays level with the last line. -->
          <div class="flex h-8 shrink-0 items-center">
            {#if assistantState.streaming}
              <IconButton icon={SquareIcon} size="lg" title={language.assistant.stop} onclick={stopTurn} />
            {:else}
              <IconButton
                icon={SendIcon}
                size="lg"
                title={language.assistant.send}
                disabled={!canSend}
                onclick={send}
              />
            {/if}
          </div>
        </div>
      </div>
    {/if}
  {/snippet}
</AssistantWindow>

{#if translationInput !== undefined}
  <TranslationDialog
    initialText={translationInput}
    bind:open={
      () => true,
      open => {
        if (!open) translationInput = undefined
      }
    }
  />
{/if}

{#snippet errorMessage()}
  {#if assistantState.error}
    <Alert variant="destructive" className="mx-3 mb-2 shrink-0 px-3 py-2 text-xs">{assistantState.error}</Alert>
  {/if}
{/snippet}

<style>
  /* Markdown quotes borrow the chat's styled block quote. */
  .assistant-reply :global(blockquote) {
    border-left: 4px solid var(--FontColorQuote1);
    background-color: color-mix(in srgb, transparent 90%, var(--FontColorQuote1) 10%);
    padding: 0.6em 1em 0.6em 1.2em;
    margin: 1em 0;
    border-radius: 0 calc(4px * var(--risu-radius-scale)) calc(4px * var(--risu-radius-scale)) 0;
    font-style: normal;
    font-weight: 500;
    color: var(--FontColorQuote1);
    quotes: none;
  }

  .assistant-reply :global(blockquote > :first-child) {
    margin-top: 0;
  }

  .assistant-reply :global(blockquote > :last-child) {
    margin-bottom: 0;
  }
</style>
