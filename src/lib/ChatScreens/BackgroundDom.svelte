<script lang="ts">
  import { ParseMarkdown } from 'src/ts/parser/parser'
  import { risuChatParser } from 'src/ts/parser/cbsParser'
  import { DBState, uiState, renderRevision, selIdState } from 'src/ts/stores.svelte'
  import { tick, untrack } from 'svelte'
  import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
  import { getChatBackground } from './chatBackground'
  const styles = getChatBackground()
  const currentChar = $derived(DBState.db?.characters?.[selIdState.selId])
  let content = $state.raw<string | null>(null)
  let audioPlayers = $state.raw<string[]>([])
  let previousRoom: string | undefined
  $effect(() => {
    const html = currentChar?.backgroundHTML
    const modules = uiState.moduleBackgroundEmbedding
    const room = `${currentChar?.chaId}|${currentChar?.chats?.[getChatPage(currentChar)]?.id}`
    // Hydration also bumps chatRoom. Only a room switch should drop existing styles.
    if (previousRoom !== room) {
      // Music shared by a character's chats keeps playing across them.
      if (!previousRoom?.startsWith(`${currentChar?.chaId}|`)) audioPlayers = []
      previousRoom = room
      content = null
    }
    if (!currentChar || !(html || modules)) {
      content = null
      audioPlayers = []
      return
    }
    void renderRevision.chatRoom
    void renderRevision.display
    const source = risuChatParser((html || '') + '\n' + (modules || ''), { chara: currentChar })
    let active = true
    let release: (() => void) | undefined
    if (styles && untrack(() => content) === null) {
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
        ;({ content, audioPlayers } = splitBackgroundAudio(md))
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
    return { content, audioPlayers: [...new Set(audioPlayers)] }
  }
</script>

{#if content}
  <div class="absolute top-0 left-0 w-full h-full">
    {@html content}
  </div>
{/if}
{#if audioPlayers.length > 0}
  <!-- The side insets leave room for SidebarArrow, which is a slim handle below lg. -->
  <div class="risu-layer-composer absolute inset-x-8 top-3 mx-auto flex max-w-sm flex-col gap-2 lg:inset-x-14">
    {#each audioPlayers as player (player)}
      {@html player}
    {/each}
  </div>
{/if}
