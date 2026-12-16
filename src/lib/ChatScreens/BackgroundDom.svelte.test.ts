// @vitest-environment happy-dom
import { mount, tick, unmount } from 'svelte'
import { expect, it, vi } from 'vitest'
import { DBState, invalidateChatRoom, invalidateDisplay, selectCharacter, uiState } from 'src/ts/stores.svelte'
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
