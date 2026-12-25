// @vitest-environment happy-dom
import { mount, tick, unmount } from 'svelte'
import { expect, it, vi } from 'vitest'
import { DBState, invalidateChatRoom, invalidateDisplay, selectCharacter, uiState } from 'src/ts/stores.svelte'
import { setChatPage } from 'src/ts/storage/chatSelection.svelte'
import BackgroundDom from './BackgroundDom.svelte'

const parse = vi.hoisted(() => vi.fn<(source: string) => Promise<string>>())
vi.mock('src/ts/parser/parser', () => ({ ParseMarkdown: parse }))
vi.mock('src/ts/parser/cbsParser', () => ({ risuChatParser: (source: string) => source }))

it('keeps module styles during display refresh and ignores late results after switching rooms', async () => {
  DBState.db = { characters: [{ chaId: 'test', chats: [{ id: 'first' }] }] } as typeof DBState.db
  selectCharacter(0)
  uiState.moduleBackgroundEmbedding = '<style>button { height: 32px }</style>'
  let finish!: (html: string) => void
  parse.mockResolvedValueOnce(uiState.moduleBackgroundEmbedding).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const target = document.createElement('div')
  const component = mount(BackgroundDom, { target })
  try {
    await vi.waitFor(() => expect(target.querySelector('style')).toBeTruthy())
    invalidateDisplay()
    await tick()
    expect(target.querySelector('style')?.textContent).toContain('32px')
    invalidateChatRoom()
    await tick()
    expect(target.querySelector('style')?.textContent).toContain('32px')
    const finishPreviousRoom = finish
    DBState.db.characters[0].chats[0].id = 'second'
    await tick()
    expect(target.querySelector('style')).toBeNull()
    finish('<style>button { height: 24px }</style>')
    await tick()
    finishPreviousRoom('<style>button { height: 48px }</style>')
    await tick()
    expect(target.querySelector('style')?.textContent).toContain('24px')
  } finally {
    await unmount(component)
    selectCharacter(-1)
    uiState.moduleBackgroundEmbedding = ''
  }
})

it('keeps players inside the chat screen and alive across rooms of the same character', async () => {
  const player = (src: string) => `<div data-risu-audio-player="1" data-audio-src="${src}"></div>`
  DBState.db = {
    characters: [
      { chaId: 'one', chats: [{ id: 'first' }, { id: 'second' }], backgroundHTML: player('/a.mp3').repeat(2) },
      { chaId: 'two', chats: [{ id: 'third' }], backgroundHTML: player('/a.mp3') },
    ],
  } as typeof DBState.db
  selectCharacter(0)
  parse.mockReset().mockImplementation(async source => source)
  const target = document.createElement('div')
  const component = mount(BackgroundDom, { target })
  const players = () => [...target.querySelectorAll('[data-risu-audio-player]')]
  try {
    await vi.waitFor(() => expect(players()).toHaveLength(1))
    const [first] = players()
    setChatPage(DBState.db.characters[0], 1)
    await vi.waitFor(() => expect(parse).toHaveBeenCalledTimes(2))
    await tick()
    expect(players()[0]).toBe(first)

    selectCharacter(1)
    await vi.waitFor(() => {
      expect(players()).toHaveLength(1)
      expect(players()[0]).not.toBe(first)
    })

    DBState.db.characters[1].backgroundHTML = ''
    await tick()
    expect(players()).toHaveLength(0)
  } finally {
    await unmount(component)
    selectCharacter(-1)
  }
})
