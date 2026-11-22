<script lang="ts">
    import { ParseMarkdown } from "src/ts/parser/parser";
    import { risuChatParser } from "src/ts/parser/cbsParser";
    import { type character } from "src/ts/storage/database.svelte";
    import { DBState, uiState } from 'src/ts/stores.svelte';
    import { renderRevision, selIdState } from "src/ts/stores.svelte";
    import Portal from "../UI/components/overlay/Portal.svelte";

    let backgroundHTML = $derived(DBState.db?.characters?.[selIdState.selId]?.backgroundHTML)
    let currentChar:character = $derived(DBState.db?.characters?.[selIdState.selId])

    function splitBackgroundAudio(html: string) {
        const audioPlayers: string[] = []
        const content = html.replace(
            /<div(?=[^>]*\bdata-risu-audio-player="1")[^>]*><\/div>/gi,
            (player) => {
                audioPlayers.push(player)
                return ''
            },
        )
        return { content, audioPlayers }
    }

</script>


{#if backgroundHTML || uiState.moduleBackgroundEmbedding}
    {#if selIdState.selId > -1}
        {#key `${renderRevision.display}|${renderRevision.chatRoom}`}
            {#await ParseMarkdown(risuChatParser((backgroundHTML || '') + '\n' + (uiState.moduleBackgroundEmbedding || ''), {chara:currentChar}), currentChar, 'back') then md}
                {const background = $derived(splitBackgroundAudio(md))}
                <div class="absolute top-0 left-0 w-full h-full">
                    {@html background.content}
                </div>
                {#if background.audioPlayers.length > 0}
                    <Portal>
                    <div class="risu-layer-chrome pointer-events-auto fixed left-1/2 top-4 flex w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 flex-col items-center gap-2">
                        {#each background.audioPlayers as player}
                            {@html player}
                        {/each}
                    </div>
                    </Portal>
                {/if}
            {/await}
        {/key}
    {/if}
{/if}
