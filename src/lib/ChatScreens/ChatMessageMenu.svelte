<script lang="ts">
    import {
        ArrowLeftRightIcon,
        BookmarkIcon,
        ImagePlusIcon,
        MessageSquareOffIcon,
        MessageSquarePlusIcon,
        ScissorsIcon,
        SplitIcon,
    } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { alertConfirmMulti, alertError, alertInput, notifyInfo, notifySuccess } from 'src/ts/alert.svelte'
    import {
        bookmarkKey,
        bookmarkState,
        createBookmark,
        deleteBookmark,
        ensureBookmarkCatalog,
    } from 'src/ts/bookmarks/bookmarkService.svelte'
    import { createPersistedChatCopy, requestImmediateSave } from 'src/ts/globalApi.svelte'
    import { contextAction } from 'src/ts/gui/longtouch'
    import { createEntityId } from 'src/ts/id'
    import {
        addChatInlaysToCharacterAssets,
        addGeneratedInlayToCharacter,
        GeneratedInlayAssetError,
    } from 'src/ts/imageGeneration/addInlayToCharacter'
    import { getCurrentCharacter, getCurrentChat } from 'src/ts/storage/database.svelte'
    import { ensureMessageId } from 'src/ts/storage/messageIdentity'
    import { DBState, invalidateChatMessageRender } from 'src/ts/stores.svelte'
    import { getUserName } from 'src/ts/util'
    import { closePopupMenu } from '../UI/PopupMenuHost.svelte'
    import { Item } from '../UI/components/dropdown-menu'
    import DropdownMenuHelp from '../UI/components/DropdownMenuHelp.svelte'

    interface Props {
        idx: number
        name: string
        disabled: boolean | 'allBefore'
        generationOwned: boolean
        isImageGeneration: boolean
        addingAsset: boolean
    }
    let { idx, name, disabled, generationOwned, isImageGeneration, addingAsset = $bindable() }: Props = $props()
    const message = $derived(getCurrentChat()?.message[idx])
    const isBookmarked = $derived.by(() => {
        const messageId = message?.chatId
        return (
            messageId &&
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
        closePopupMenu()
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
        const assignedId = !selected.chatId
        const target = { characterId, chatId: chat.id, messageId: ensureMessageId(selected).chatId }
        if (assignedId) {
            await requestImmediateSave({ characterIds: [characterId], chatTargets: [{ characterId, chatId: chat.id }] })
        }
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

{#if isImageGeneration}
    <Item
        disabled={generationOwned || addingAsset}
        onSelect={() => addImages(false)}
        {@attach contextAction(addChatImages)}
    >
        <ImagePlusIcon />
        <span>{language.addInlayImageToAssets}</span>
    </Item>
{:else}
    <Item disabled={generationOwned} onSelect={toggleMessageRole}>
        <ArrowLeftRightIcon />
        <span>{language.changeMessageRole}</span>
    </Item>
{/if}
<Item
    disabled={generationOwned}
    class={isBookmarked ? 'button-icon-bookmark text-primary' : 'button-icon-bookmark'}
    onSelect={toggleBookmark}
>
    <BookmarkIcon />
    <span>{language.bookmark.singular}</span>
</Item>
<Item disabled={generationOwned} onSelect={branch}>
    <SplitIcon />
    <span>{language.branch}</span>
</Item>
<Item
    disabled={generationOwned}
    onSelect={() => {
        if (message) message.disabled = !message.disabled
    }}
>
    {#if disabled === true}<MessageSquarePlusIcon />{:else}<MessageSquareOffIcon />{/if}
    <span>{disabled === true ? language.enableMessage : language.disableMessage}</span>
</Item>
<Item
    disabled={generationOwned}
    onSelect={() => {
        if (message) message.disabled = message.disabled === 'allBefore' ? false : 'allBefore'
    }}
>
    <ScissorsIcon />
    <span>{language.disableAbove}</span>
    <DropdownMenuHelp text={language.disableAboveHelp} />
</Item>
