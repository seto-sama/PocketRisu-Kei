// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount, type ComponentProps } from 'svelte'
import type { Database, loreBook } from 'src/ts/storage/database.svelte'

const mocks = vi.hoisted(() => ({ db: {} as Database, confirm: vi.fn() }))
vi.mock('src/ts/stores.svelte', () => ({
    DBState: {
        get db() {
            return mocks.db
        },
    },
}))
vi.mock('src/ts/globalApi.svelte', () => ({ requestImmediateSave: vi.fn(async () => {}) }))
vi.mock('src/ts/alert.svelte', () => ({ alertConfirm: mocks.confirm, notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('src/ts/storage/chatStorage', () => ({ ensureChatHydrated: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))

import RemoveAllButton from './RemoveAllButton.svelte'
import { canUndo, clearUndoHistory, undoLastAction } from 'src/ts/undo'
import { deactivateLorebookEntries } from 'src/ts/lorebookLocalActivation'

const mounted: ReturnType<typeof mount>[] = []

beforeEach(() => {
    clearUndoHistory()
    mocks.confirm.mockReset()
    const db = $state({ modules: [], characters: [] } as unknown as Database)
    mocks.db = db
})

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component)))
    document.body.replaceChildren()
})

async function render(props: ComponentProps<typeof RemoveAllButton>) {
    const target = document.createElement('div')
    document.body.appendChild(target)
    mounted.push(mount(RemoveAllButton, { target, props }))
    await tick()
    return target.querySelector('button')!
}

it('confirms before clearing a stored list and restores only its owner with undo', async () => {
    mocks.db.characters = [
        {
            chaId: 'a',
            customscript: [
                { comment: 'Synthetic regex', in: 'a', out: 'b', type: 'editinput' },
                { comment: 'Synthetic regex', in: 'a', out: 'b', type: 'editoutput' },
            ],
            chats: [],
        },
        { chaId: 'b', customscript: [{ comment: 'Other regex', in: 'x', out: 'y', type: 'editoutput' }], chats: [] },
    ] as Database['characters']
    const owner = mocks.db.characters[0]
    const button = await render({
        get value() {
            return owner.customscript
        },
        target: 'Test scripts',
    })

    mocks.confirm.mockResolvedValueOnce(false)
    button.click()
    await tick()
    expect(owner.customscript).toHaveLength(2)
    expect(canUndo()).toBe(false)
    expect(mocks.confirm).toHaveBeenLastCalledWith(expect.stringContaining('Test scripts'))

    mocks.confirm.mockResolvedValueOnce(true)
    button.click()
    await expect.poll(() => owner.customscript.length).toBe(0)
    expect(button.disabled).toBe(true)
    expect(mocks.confirm).toHaveBeenCalledTimes(2)
    mocks.db.characters.reverse()
    expect(await undoLastAction()).toBe(true)
    expect(owner.customscript[0].comment).toBe('Synthetic regex')
    expect(owner.customscript.map(script => script.type)).toEqual(['editinput', 'editoutput'])
    expect(mocks.db.characters[0].customscript[0].comment).toBe('Other regex')
    await tick()
    expect(button.disabled).toBe(false)
})

it('clears lorebook folders and their linked chat entries together and restores both', async () => {
    mocks.db.characters = [
        {
            chaId: 'a',
            globalLore: [
                { mode: 'folder', key: 'folder' },
                { mode: 'normal', id: 'linked', folder: 'folder' },
                { mode: 'normal' },
            ],
            chats: [
                {
                    id: 'chat',
                    localLore: [{ mode: 'child', id: 'linked' }, { mode: 'normal', id: 'local' }, { mode: 'normal' }],
                },
            ],
        },
    ] as Database['characters']
    const owner = mocks.db.characters[0]
    const chat = owner.chats[0]
    const button = await render({
        get value() {
            return owner.globalLore
        },
        target: 'Test entries',
        undoLists: [owner.globalLore, chat.localLore],
        onRemove: () => {
            deactivateLorebookEntries(owner.globalLore, chat.localLore)
            owner.globalLore.splice(0)
        },
    })

    mocks.confirm.mockResolvedValueOnce(true)
    button.click()
    await expect.poll(() => owner.globalLore.length).toBe(0)
    expect(chat.localLore).toEqual([{ mode: 'normal', id: 'local' }, { mode: 'normal' }])
    expect(await undoLastAction()).toBe(true)
    expect(owner.globalLore).toHaveLength(3)
    expect(chat.localLore[0]).toEqual({ mode: 'child', id: 'linked' })
    expect(chat.localLore).toHaveLength(3)
})

it('confirms once for an unsaved module list and disables the button when empty', async () => {
    const value = $state([{ mode: 'normal', key: 'synthetic' }] as loreBook[])
    const button = await render({ value, target: 'Draft entries' })
    mocks.confirm.mockResolvedValueOnce(true)
    button.click()
    await expect.poll(() => value.length).toBe(0)
    expect(mocks.confirm).toHaveBeenCalledTimes(1)
    expect(canUndo()).toBe(false)
    expect(button.disabled).toBe(true)
})
