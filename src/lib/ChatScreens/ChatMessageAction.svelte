<script lang="ts">
  import { MessageSquarePlusIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { alertConfirmMulti, alertError, alertInput, notifyInfo, notifySuccess } from 'src/ts/alert.svelte'
  import {
    bookmarkKey,
    bookmarkState,
    createBookmark,
    deleteBookmark,
    ensureBookmarkCatalog,
  } from 'src/ts/bookmarks/bookmarkService.svelte'
  import { createPersistedChatCopy } from 'src/ts/globalApi.svelte'
  import { requestImmediateSave } from 'src/ts/storage/databaseSave.svelte'
  import { createEntityId } from 'src/ts/id'
  import {
    addChatInlaysToCharacterAssets,
    addGeneratedInlayToCharacter,
    GeneratedInlayAssetError,
  } from 'src/ts/imageGeneration/addInlayToCharacter'
  import type { MessageActionId } from 'src/ts/messageActions'
  import { getCurrentCharacter, getCurrentChat } from 'src/ts/storage/database.svelte'
  import { DBState, invalidateChatMessageRender } from 'src/ts/stores.svelte'
  import { getUserName } from 'src/ts/util'
  import ChatAdaptiveAction from './ChatAdaptiveAction.svelte'

  interface Props {
    id: Exclude<MessageActionId, 'translate' | 'edit' | 'copy' | 'tts' | 'remove'>
    menu: boolean
    idx: number
    name: string
    disabled: boolean | 'allBefore'
    generationOwned: boolean
    isImageGeneration: boolean
    addingAsset: boolean
  }
  let { id, menu, idx, name, disabled, generationOwned, isImageGeneration, addingAsset = $bindable() }: Props = $props()
  const message = $derived(getCurrentChat()?.message[idx])
  const isBookmarked = $derived.by(() => {
    const messageId = message?.chatId
    return (
      !!messageId &&
      bookmarkState.keys.has(
        bookmarkKey({
          characterId: getCurrentCharacter().chaId,
          chatId: getCurrentChat().id,
          messageId,
        }),
      )
    )
  })

  function toggleMessageRole() {
    if (!message) return
    message.role = message.role === 'char' ? 'user' : 'char'
    invalidateChatMessageRender(idx)
  }

  async function addImages(all: boolean) {
    const character = getCurrentCharacter()
    const chat = getCurrentChat()
    const target = message
    if (addingAsset || character?.type !== 'character' || !chat || target?.kind !== 'imageGeneration') return
    addingAsset = true
    try {
      let success: string
      if (all) {
        const added = await addChatInlaysToCharacterAssets(
          chat.message.map(m => m.data),
          character,
        )
        if (!added) return notifyInfo(language.noChatImagesAddedToAssets)
        success = language.chatImagesAddedToAssets(added)
      } else {
        const actions = [
          { id: 'icon' as const, label: language.charIcon },
          { id: 'additional' as const, label: language.additionalAssets },
        ]
        const action = actions[await alertConfirmMulti(language.addInlayImagePrompt, actions)]
        if (!action) return
        await addGeneratedInlayToCharacter(target.data, character, action.id)
        success = language.inlayImageAddedToAssets
      }
      await requestImmediateSave({ characterIds: [character.chaId] })
      notifySuccess(success)
    } catch (error) {
      alertError(error instanceof GeneratedInlayAssetError ? language.inlayGallery.inlayMissing : error)
    } finally {
      addingAsset = false
    }
  }

  function addChatImages(event: MouseEvent) {
    event.preventDefault()
    return addImages(true)
  }

  function defaultBookmarkName(content: string) {
    const lines = content.split('\n')
    const punctuation = `!@#$%^&*()_+-=[]{}|;:'",.<>/?`
    for (let i = Math.floor(lines.length / 2); i < lines.length; i++) {
      const line = lines[i]
      if (line && !punctuation.includes(line[0])) return line.trim().slice(0, 50) + '...'
    }
    return content.slice(0, 50) + '...'
  }

  async function toggleBookmark() {
    const chat = getCurrentChat()
    const selected = message
    if (!selected) return
    const characterId = getCurrentCharacter().chaId
    const sender = selected.role === 'user' ? getUserName() : name
    await ensureBookmarkCatalog()
    if (chat.message[idx] !== selected) return
    const target = { characterId, chatId: chat.id, messageId: selected.chatId }
    if (bookmarkState.keys.has(bookmarkKey(target))) {
      await deleteBookmark(target)
    } else {
      const newName = await alertInput(language.bookmarkAskNameOrDefault, [], '')
      await createBookmark(target, newName?.trim() || sender + '| ' + defaultBookmarkName(selected.data))
    }
  }

  async function branch() {
    const character = getCurrentCharacter()
    const chat = getCurrentChat()
    const index = idx
    const selected = chat?.message[index]
    if (!selected) return
    if (DBState.db.createFolderOnBranch && !chat.folderId) {
      const id = createEntityId()
      character.chatFolders ??= []
      character.chatFolders.unshift({ id, name: `Branches of ${chat.name}`, folded: false })
      chat.folderId = id
    }
    try {
      await createPersistedChatCopy(character, chat, 'Branch', copy => {
        copy.message = copy.message.slice(0, index + 1)
        copy.message.push({
          role: 'char',
          data: `{{specialcomment::branchedfrom::${chat.id}::${chat.name}::${selected.chatId}::}}`,
          isComment: true,
          disabled: true,
          chatId: createEntityId(),
        })
      })
    } catch (error) {
      alertError(error)
    }
  }
</script>

{#if id === 'addImage'}
  {#if isImageGeneration}
    <ChatAdaptiveAction
      {id}
      {menu}
      disabled={generationOwned || addingAsset}
      onclick={() => addImages(false)}
      oncontext={addChatImages}
    />
  {/if}
{:else if id === 'role'}
  {#if !isImageGeneration}
    <ChatAdaptiveAction {id} {menu} disabled={generationOwned} onclick={toggleMessageRole} />
  {/if}
{:else if id === 'bookmark'}
  <ChatAdaptiveAction {id} {menu} active={isBookmarked} disabled={generationOwned} onclick={toggleBookmark} />
{:else if id === 'branch'}
  <ChatAdaptiveAction {id} {menu} disabled={generationOwned} onclick={branch} />
{:else if id === 'disable'}
  <ChatAdaptiveAction
    {id}
    {menu}
    icon={disabled === true ? MessageSquarePlusIcon : undefined}
    label={disabled === true ? language.enableMessage : undefined}
    disabled={generationOwned}
    onclick={() => {
      if (message) message.disabled = !message.disabled
    }}
  />
{:else}
  <ChatAdaptiveAction
    {id}
    {menu}
    help={language.disableAboveHelp}
    disabled={generationOwned}
    onclick={() => {
      if (message) message.disabled = message.disabled === 'allBefore' ? false : 'allBefore'
    }}
  />
{/if}
