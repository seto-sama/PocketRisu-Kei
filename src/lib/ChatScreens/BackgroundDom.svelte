<script lang="ts">
    import { ParseMarkdown } from 'src/ts/parser/parser'
    import { risuChatParser } from 'src/ts/parser/cbsParser'
    import { DBState, uiState, renderRevision, selIdState } from 'src/ts/stores.svelte'
    import { tick, untrack } from 'svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
    import { getChatBackground } from './chatBackground'
    import Portal from '../UI/components/overlay/Portal.svelte'

    const styles = getChatBackground()
    const currentChar = $derived(DBState.db?.characters?.[selIdState.selId])
    let background = $state.raw<ReturnType<typeof splitBackgroundAudio> | null>(null)
    let previousRoom: string | undefined

    $effect(() => {
        const html = currentChar?.backgroundHTML
        const modules = uiState.moduleBackgroundEmbedding
        const room = `${currentChar?.chaId}|${currentChar?.chats?.[getChatPage(currentChar)]?.id}`
        // Hydration also bumps chatRoom. Only a room switch should drop existing styles.
        if (previousRoom !== room) {
            previousRoom = room
            background = null
        }
        if (!currentChar || !(html || modules)) {
            background = null
            return
        }

        void renderRevision.chatRoom
        void renderRevision.display
        const source = risuChatParser((html || '') + '\n' + (modules || ''), { chara: currentChar })
        let active = true
        let release: (() => void) | undefined
        if (styles && !untrack(() => background)) {
            styles.pending = new Promise<void>(resolve => {
                release = () => {
                    styles.pending = undefined
                    resolve()
                }
            })
        }
        void ParseMarkdown(source, currentChar, 'back')
            .then(async md => {
                if (!active) return
                background = splitBackgroundAudio(md)
                await tick()
            })
            .catch(error => {
                if (active) console.error(error)
            })
            .finally(() => {
                if (active) release?.()
            })
        return () => {
            active = false
            release?.()
        }
    })

    function splitBackgroundAudio(html: string) {
        const audioPlayers: string[] = []
        const content = html.replace(/<div(?=[^>]*\bdata-risu-audio-player="1")[^>]*><\/div>/gi, player => {
            audioPlayers.push(player)
            return ''
        })
        return { content, audioPlayers }
    }
</script>

{#if background}
    <div class="absolute top-0 left-0 w-full h-full">
        {@html background.content}
    </div>
    {#if background.audioPlayers.length > 0}
        <Portal>
            <div
                class="risu-layer-chrome pointer-events-auto fixed left-1/2 top-4 flex w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 flex-col items-center gap-2"
            >
                {#each background.audioPlayers as player}
                    {@html player}
                {/each}
            </div>
        </Portal>
    {/if}
{/if}
