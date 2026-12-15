<script lang="ts">
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'

    import { language } from 'src/lang'
    import { type loreBook } from 'src/ts/storage/database.svelte'
    import { DBState, selIdState } from 'src/ts/stores.svelte'
    import LoreBookData from './LoreBookData.svelte'
    import Sortable from 'sortablejs/modular/sortable.core.esm.js'
    import { sortableOptions } from 'src/ts/util'
    import { getAnimationDuration } from 'src/ts/gui/animation'
    import { createEntityId } from 'src/ts/id'
    import DisclosureList from '../../UI/components/DisclosureList.svelte'
    import { restoreSortableDragOrigin, type SortableDragOrigin } from '../../UI/components/SortableList.svelte'
    import { reorderLoreBooks } from './lorebookDrag'

    interface Props {
        submenu?: number
        externalLoreBooks?: loreBook[]
        showFolder?: string
        moduleMode?: boolean
        openedRefs?: Set<loreBook>
    }

    let {
        submenu = 0,
        externalLoreBooks = $bindable(null),
        showFolder = '',
        moduleMode = false,
        openedRefs = $bindable(new Set<loreBook>()),
    }: Props = $props()
    let ele: HTMLDivElement = $state()
    let sorted = $state(0)
    const idgroup = 'a' + createEntityId()

    $effect(() => {
        if (!ele) return
        let dragOrigin: SortableDragOrigin | null = null
        const sortable = Sortable.create(ele, {
            ...sortableOptions,
            group: 'lorebook',
            draggable: '[data-risu-idx]:not([data-risu-hidden])',
            filter: undefined,
            onMove: event => !(event.dragged.dataset.loreMode === 'folder' && event.to.dataset.showFolder),
            handle: '[data-disclosure-toggle]',
            swapThreshold: 0.9,
            animation: getAnimationDuration(150),
            chosenClass: 'risu-chosen-item',
            dragClass: 'risu-drag-item',
            ghostClass: 'risu-ghost-item',

            onStart: event => {
                dragOrigin = { item: event.item, parent: event.from, nextSibling: event.item.nextSibling }
            },
            onEnd: evt => {
                if (evt.oldIndex === evt.newIndex && evt.from === evt.to) {
                    dragOrigin = null
                    return
                }

                let currentArray: loreBook[]
                if (externalLoreBooks) {
                    currentArray = externalLoreBooks
                } else if (submenu === 1) {
                    currentArray =
                        DBState.db.characters[selIdState.selId].chats[
                            getChatPage(DBState.db.characters[selIdState.selId])
                        ].localLore
                } else {
                    currentArray = DBState.db.characters[selIdState.selId].globalLore
                }

                const newArray = reorderLoreBooks(evt.to, evt.item, currentArray)
                restoreSortableDragOrigin(dragOrigin)
                dragOrigin = null
                if (!newArray) {
                    return
                }

                if (externalLoreBooks) {
                    // Mutate the bound array so module editors see the reorder.
                    externalLoreBooks.splice(0, externalLoreBooks.length, ...newArray)
                } else if (submenu === 1) {
                    DBState.db.characters[selIdState.selId].chats[
                        getChatPage(DBState.db.characters[selIdState.selId])
                    ].localLore = newArray
                } else {
                    DBState.db.characters[selIdState.selId].globalLore = newArray
                }

                // Rebind the list after Svelte renders its new rows.
                sorted += 1
            },
        })
        return () => {
            sortable.destroy()
            dragOrigin = null
        }
    })

    function removeFromLoreBooks(lore: loreBook[], book: loreBook) {
        if (book.mode === 'folder') {
            lore.forEach(item => {
                if (item.folder === book.key && openedRefs.has(item)) {
                    onClose(true, item)
                }
            })

            const nextLore = lore.filter(item => item !== book && item.folder !== book.key)
            lore.splice(0, lore.length, ...nextLore)
            return
        }

        const idx = lore.indexOf(book)
        if (idx !== -1) {
            lore.splice(idx, 1)
        }
    }

    const onOpen = (_isDetail: boolean = true, bookRef?: loreBook) => {
        if (bookRef) {
            openedRefs.add(bookRef)
            openedRefs = new Set(openedRefs)
        }
    }
    const onClose = (_isDetail: boolean = true, bookRef?: loreBook) => {
        if (bookRef) {
            openedRefs.delete(bookRef)
            openedRefs = new Set(openedRefs)
        }
    }
</script>

{#key sorted}
    <DisclosureList
        appearance="row"
        className="{externalLoreBooks ? '' : 'mt-1'} {showFolder ? 'risu-tree-list' : ''}"
        bind:element={ele}
        data-show-folder={showFolder || ''}
    >
        {#if externalLoreBooks}
            {const visibleItems = $derived(
                externalLoreBooks.filter(book => (!showFolder && !book.folder) || showFolder === book.folder),
            )}
            {const lastVisibleItem = $derived(visibleItems[visibleItems.length - 1])}
            {#if visibleItems.length === 0}
                <EmptyState
                    title={showFolder ? language.lorebookFolderEmpty : language.noLorebook}
                    description=""
                    layout="inline"
                />
            {/if}
            {#if externalLoreBooks.length > 0}
                {#each externalLoreBooks as book, i}
                    {#if (!showFolder && !book.folder) || showFolder === book.folder}
                        <LoreBookData
                            {idgroup}
                            bind:value={externalLoreBooks[i]}
                            idx={i}
                            {moduleMode}
                            bind:openedRefs
                            isOpen={openedRefs.has(book)}
                            isLastInContainer={book === lastVisibleItem}
                            onRemove={() => {
                                if (openedRefs.has(book) && !book.folder) {
                                    onClose(true, book)
                                } else if (openedRefs.has(book) && book.folder) {
                                    onClose(false, book)
                                }

                                removeFromLoreBooks(externalLoreBooks, book)
                            }}
                            onOpen={(isDetail = true) => onOpen(isDetail, book)}
                            onClose={(isDetail = true) => onClose(isDetail, book)}
                            bind:externalLoreBooks
                        />
                    {:else}
                        <div
                            data-risu-idx={i}
                            data-risu-idgroup={idgroup}
                            data-risu-hidden="true"
                            style="display: none;"
                        ></div>
                    {/if}
                {/each}
            {/if}
        {:else if submenu === 0}
            {const visibleItems = $derived(
                DBState.db.characters[selIdState.selId].globalLore.filter(
                    book => (!showFolder && !book.folder) || showFolder === book.folder,
                ),
            )}
            {const lastVisibleItem = $derived(visibleItems[visibleItems.length - 1])}
            {#if visibleItems.length === 0}
                <EmptyState
                    title={showFolder ? language.lorebookFolderEmpty : language.noLorebook}
                    description=""
                    layout="inline"
                />
            {/if}
            {#if DBState.db.characters[selIdState.selId].globalLore.length > 0}
                {#each DBState.db.characters[selIdState.selId].globalLore as book, i}
                    {#if (!showFolder && !book.folder) || showFolder === book.folder}
                        <LoreBookData
                            {idgroup}
                            bind:value={DBState.db.characters[selIdState.selId].globalLore[i]}
                            idx={i}
                            bind:openedRefs
                            isOpen={openedRefs.has(book)}
                            isLastInContainer={book === lastVisibleItem}
                            onRemove={() => {
                                if (openedRefs.has(book) && !book.folder) {
                                    onClose(true, book)
                                } else if (openedRefs.has(book) && book.folder) {
                                    onClose(false, book)
                                }

                                const lore = DBState.db.characters[selIdState.selId].globalLore
                                removeFromLoreBooks(lore, book)
                                DBState.db.characters[selIdState.selId].globalLore = lore
                            }}
                            onOpen={(isDetail = true) => onOpen(isDetail, book)}
                            onClose={(isDetail = true) => onClose(isDetail, book)}
                            bind:externalLoreBooks={DBState.db.characters[selIdState.selId].globalLore}
                        />
                    {:else}
                        <div
                            data-risu-idx={i}
                            data-risu-idgroup={idgroup}
                            data-risu-hidden="true"
                            style="display: none;"
                        ></div>
                    {/if}
                {/each}
            {/if}
        {:else if submenu === 1}
            {const visibleItems = $derived(
                DBState.db.characters[selIdState.selId].chats[
                    getChatPage(DBState.db.characters[selIdState.selId])
                ].localLore.filter(book => (!showFolder && !book.folder) || showFolder === book.folder),
            )}
            {const lastVisibleItem = $derived(visibleItems[visibleItems.length - 1])}
            {#if visibleItems.length === 0}
                <EmptyState
                    title={showFolder ? language.lorebookFolderEmpty : language.noLorebook}
                    description=""
                    layout="inline"
                />
            {/if}
            {#if DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].localLore.length > 0}
                {#each DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].localLore as book, i}
                    {#if (!showFolder && !book.folder) || showFolder === book.folder}
                        <LoreBookData
                            {idgroup}
                            bind:value={
                                DBState.db.characters[selIdState.selId].chats[
                                    getChatPage(DBState.db.characters[selIdState.selId])
                                ].localLore[i]
                            }
                            idx={i}
                            bind:openedRefs
                            isOpen={openedRefs.has(book)}
                            isLastInContainer={book === lastVisibleItem}
                            onRemove={() => {
                                if (openedRefs.has(book) && !book.folder) {
                                    onClose(true, book)
                                } else if (openedRefs.has(book) && book.folder) {
                                    onClose(false, book)
                                }

                                const lore =
                                    DBState.db.characters[selIdState.selId].chats[
                                        getChatPage(DBState.db.characters[selIdState.selId])
                                    ].localLore
                                removeFromLoreBooks(lore, book)
                                DBState.db.characters[selIdState.selId].chats[
                                    getChatPage(DBState.db.characters[selIdState.selId])
                                ].localLore = lore
                            }}
                            onOpen={(isDetail = true) => onOpen(isDetail, book)}
                            onClose={(isDetail = true) => onClose(isDetail, book)}
                            bind:externalLoreBooks={
                                DBState.db.characters[selIdState.selId].chats[
                                    getChatPage(DBState.db.characters[selIdState.selId])
                                ].localLore
                            }
                        />
                    {:else}
                        <div
                            data-risu-idx={i}
                            data-risu-idgroup={idgroup}
                            data-risu-hidden="true"
                            style="display: none;"
                        ></div>
                    {/if}
                {/each}
            {/if}
        {/if}
    </DisclosureList>
{/key}
