// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import Toggles from './Toggles.svelte'
import { DBState, overlayState, selectCharacter } from 'src/ts/stores.svelte'
import { language } from 'src/lang'
import { getGlobalChatVar } from 'src/ts/parser/chatVar.svelte'
import { risuChatParser } from 'src/ts/parser/cbsParser'
import { applyToggleValues } from 'src/ts/storage/database.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({ downloadFile: () => {}, saveAsset: async () => '' }))
vi.mock('src/ts/storage/autoStorage', () => ({ forageStorage: { realStorage: null } }))
vi.mock('src/ts/alert.svelte', () => ({
    alertConfirm: async () => true,
    notifySuccess: () => {},
    alertError: () => {},
}))

const mounted: ReturnType<typeof mount>[] = []

beforeEach(() => {
    selectCharacter(0)
    DBState.db = {
        characters: [{ chats: [{
            message: [],
        }] }],
        globalChatVariables: {},
        customPromptTemplateToggle: 'flag=Flag\nchoice=Choice=select=First,Second',
        promptTemplate: [], modules: [], enabledModules: [],
    } as any
    overlayState.togglePresetsOpen = false
})

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component)))
    document.body.replaceChildren()
})

async function renderToggles() {
    const target = document.createElement('div')
    document.body.appendChild(target)
    mounted.push(mount(Toggles, { target }))
    await tick()
    return target
}

describe('toggle pin controls', () => {
    it('pins defaults, tracks saved changes and captures newly defined toggles', async () => {
        const target = await renderToggles()
        expect(getGlobalChatVar('toggle_choice')).toBe('0')
        const pin = [...target.querySelectorAll('button')].find(button => button.textContent?.trim() === language.togglePinLabel)!
        pin.click()
        await tick()
        const save = [...target.querySelectorAll('button')].find(button => button.textContent?.trim() === language.togglePinUpdateLabel)!
        expect(save.disabled).toBe(true)

        const control = target.querySelector<HTMLButtonElement>('[role="switch"]')!
        control.click()
        await tick()
        expect(getGlobalChatVar('toggle_flag')).toBe('1')
        expect(save.disabled).toBe(false)
        expect(save.textContent?.trim()).toBe('1')

        control.click()
        await tick()
        expect(getGlobalChatVar('toggle_flag')).toBe('0')
        expect(save.disabled).toBe(true)
        expect(save.textContent?.trim()).toBe(language.togglePinUpdateLabel)

        DBState.db.globalChatVariables.toggle_unrelated = '1'
        await tick()
        expect(save.disabled).toBe(true)

        DBState.db.characters[0].customModuleToggle = 'newflag=New flag'
        await tick()
        expect(save.disabled).toBe(false)
        expect(save.textContent?.trim()).toBe(language.togglePinUpdateLabel)
        const newControl = [...target.querySelectorAll<HTMLButtonElement>('[role="switch"]')].at(-1)!
        newControl.click()
        await tick()
        expect(save.textContent?.trim()).toBe(language.togglePinUpdateLabel)

        save.click()
        await tick()
        expect(DBState.db.characters[0].chats[0].savedToggleValues).toHaveProperty('toggle_newflag', '1')
        expect(save.disabled).toBe(true)
    })

    it('keeps the displayed select and CBS at zero after applying a preset without its key', async () => {
        const target = await renderToggles()
        DBState.db.globalChatVariables.toggle_choice = '1'
        await tick()
        expect(risuChatParser('[{{getglobalvar::toggle_choice}}]')).toBe('[1]')

        applyToggleValues({ toggle_flag: '1' })
        await tick()
        expect(target.querySelector('[data-slot="select-trigger"]')!.textContent?.trim()).toBe('First')
        expect(risuChatParser('[{{getglobalvar::toggle_choice}}]')).toBe('[0]')
    })

    it('keeps the preset picker available with chat binding disabled', async () => {
        DBState.db.disableToggleBinding = true
        DBState.db.customPromptTemplateToggle = ''
        const target = await renderToggles()
        target.querySelector<HTMLButtonElement>('button')!.click()
        await tick()
        expect(overlayState.togglePresetsOpen).toBe(true)
    })
})
