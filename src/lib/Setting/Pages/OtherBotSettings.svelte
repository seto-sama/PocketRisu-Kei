<script lang="ts">
  import { stripThoughts } from '../../../../shared/thoughts.mjs'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import { getChatDatabase } from 'src/ts/storage/chatPromptState.svelte'
  import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
  import { selectedFirstMessage } from 'src/ts/process/selectedFirstMessage'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import { language } from 'src/lang'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { DBState, settingsMenu, selIdState } from 'src/ts/stores.svelte'
  import { untrack } from 'svelte'
  import { tokenizePreset, type PromptItem } from 'src/ts/process/prompt'
  import { getAuthorNoteDefaultText, getPersonaPrompt } from 'src/ts/util'
  import { ChatTokenizer, getCharacterLoreToken } from 'src/ts/tokenizer'
  import {
    getRecentContextToken,
    selectActiveChatMessages,
    type TokenizableChatMessage,
  } from 'src/ts/chatContextTokens'
  import HypaMemorySettings from './HypaMemorySettings.svelte'
  import TTSSettings from './TTSSettings.svelte'
  import ImageSettings from './ImageSettings.svelte'
  import ImageReferenceSettings from './ImageReferenceSettings.svelte'
  import { getGenerationModelPreset } from 'src/ts/process/models/modelString'
  import { resolveChatMaxContextTokens } from 'src/ts/process/request/modelPresetBinding'
  import { risuChatParser } from 'src/ts/parser/cbsParser'
  let { embedded = false }: { embedded?: boolean } = $props()
  $effect(() => {
    const settings = DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId]?.settings
    const currentValue = settings?.similarMemoryRatio
    if (!currentValue) return
    untrack(() => {
      const newValue = Math.min(currentValue, 1)
      settings.similarMemoryRatio = newValue
      if (newValue + settings.recentMemoryRatio > 1) settings.recentMemoryRatio = 1 - newValue
    })
  })
  $effect(() => {
    const settings = DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId]?.settings
    const currentValue = settings?.recentMemoryRatio
    if (!currentValue) return
    untrack(() => {
      const newValue = Math.min(currentValue, 1)
      settings.recentMemoryRatio = newValue
      if (newValue + settings.similarMemoryRatio > 1) settings.similarMemoryRatio = 1 - newValue
    })
  })

  async function getMaxMemoryRatio(): Promise<number> {
    const char = DBState.db.characters[selIdState.selId]
    const chat = char?.chats?.[getChatPage(char)]
    if (!char || !chat) return 0
    const settings = DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId]?.settings
    if (!settings) return 0
    const { promptTemplate } = getChatDatabase(chat)
    const maxLoreToken = char.loreSettings?.tokenBudget ?? DBState.db.loreBookToken
    const tokenizer = new ChatTokenizer(getGenerationModelPreset('model', chat))
    const selectedMessages = selectActiveChatMessages(chat, settings.queryChatCount)
    const recentCandidates: TokenizableChatMessage[] = []
    const recentMessages = selectedMessages.messages
    if (
      recentMessages.length < settings.queryChatCount &&
      !selectedMessages.startsAfterCutoff &&
      !chat.firstMessageDisabled
    ) {
      const firstMessage = selectedFirstMessage(char, chat.fmIndex)
      recentCandidates.push({
        role: 'assistant',
        content: stripThoughts(risuChatParser(firstMessage, { chara: char })),
      })
    }
    recentCandidates.push(
      ...recentMessages.map(message => ({
        role: message.role === 'user' ? ('user' as const) : ('assistant' as const),
        content: stripThoughts(risuChatParser(message.data, { chara: char, role: message.role })),
      })),
    )
    const cardTexts: Partial<Record<PromptItem['type'], string>> = {
      description: char.desc,
      persona: getPersonaPrompt(chat),
      authornote: chat.note || getAuthorNoteDefaultText(chat),
    }
    const cardMessages = promptTemplate.flatMap(({ type }) =>
      cardTexts[type] ? [{ role: 'system' as const, content: risuChatParser(cardTexts[type], { chara: char }) }] : [],
    )
    const [promptTemplateToken, loreToken] = await Promise.all([
      tokenizePreset(promptTemplate.filter(card => card.type !== 'jailbreak' || DBState.db.jailbreakToggle)),
      getCharacterLoreToken(char),
    ])
    const recentChatToken = await getRecentContextToken(recentCandidates, settings.queryChatCount, tokenizer)
    const cardToken = await getRecentContextToken(cardMessages, cardMessages.length, tokenizer)
    const requiredToken = promptTemplateToken + cardToken + Math.min(loreToken, maxLoreToken) + recentChatToken
    const maxContext = resolveChatMaxContextTokens(chat)
    if (maxContext === 0) return 0
    return Math.floor(Math.max((maxContext - requiredToken) / maxContext, 0) * 100) / 100
  }
  const maxMemoryRatio = $derived(getMaxMemoryRatio())
</script>

<SettingPage title={embedded ? undefined : language.otherBots}>
  <SettingTabs tabs={settingTabs(settingsPages.otherBots)} bind:selected={settingsMenu.otherBots} />

  {#if settingsMenu.otherBots === 0}
    <HypaMemorySettings {maxMemoryRatio} />
  {:else if settingsMenu.otherBots === 1}
    <TTSSettings />
  {:else if settingsMenu.otherBots === 2}
    <ImageSettings />
  {:else if settingsMenu.otherBots === 3}
    <ImageReferenceSettings />
  {/if}
</SettingPage>
