// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import TriggerV2List from './TriggerV2List.svelte'
import type { triggerscript } from 'src/ts/process/triggerTypes'
import { language } from 'src/lang'
import { DBState } from 'src/ts/stores.svelte'
import TriggerListHarness from './TriggerListHarness.test.svelte'
import * as globalApi from 'src/ts/globalApi.svelte'
import { clearUndoHistory, undoLastAction } from 'src/ts/undo'

vi.mock('src/ts/alert.svelte', async importOriginal => ({
    ...(await importOriginal<typeof import('src/ts/alert.svelte')>()),
    alertConfirm: vi.fn(async () => true),
}))

const mounted: ReturnType<typeof mount>[] = []

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.innerHTML = ''
})

describe('Trigger V2 effect picker', () => {
    test('initializes an empty stored list and restores events after row deletion and bulk clear', async () => {
        clearUndoHistory()
        const save = vi.spyOn(globalApi, 'requestImmediateSave').mockResolvedValue(undefined)
        DBState.db = {
            modules: [],
            characters: [{ chaId: 'synthetic-character', triggerscript: [], chats: [] }],
        } as never
        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(TriggerListHarness, { target }))
        try {
            const triggers = () => DBState.db.characters[0].triggerscript
            const addButton = () =>
                target.querySelector<HTMLButtonElement>(`[data-action-bar] button[aria-label="${language.add}"]`)!
            await expect.poll(() => triggers().length).toBe(1)
            expect(triggers()[0].effect[0].type).toBe('v2Header')
            expect(target.querySelector('[data-trigger-v2-index]')).toBeNull()

            addButton().click()
            await expect.poll(() => triggers().length).toBe(2)
            expect(target.querySelector('[data-trigger-v2-index="1"]')).toBeTruthy()

            target.querySelector<HTMLButtonElement>('[data-disclosure-action="delete"]')!.click()
            await expect.poll(() => triggers().length).toBe(1)
            expect(target.querySelector('[data-trigger-v2-index]')).toBeNull()
            expect(triggers()[0].effect[0].type).toBe('v2Header')

            addButton().click()
            await expect.poll(() => triggers().length).toBe(2)
            addButton().click()
            await expect.poll(() => triggers().length).toBe(3)
            const expected = JSON.parse(JSON.stringify(triggers())) as triggerscript[]

            const button = target.querySelector<HTMLButtonElement>(`button[aria-label="${language.deleteAll}"]`)!
            button.click()
            await expect.poll(() => triggers().length).toBe(1)
            expect(triggers()[0].effect[0].type).toBe('v2Header')
            expect(target.querySelector('[data-trigger-v2-index]')).toBeNull()
            await expect.poll(() => button.disabled).toBe(true)

            expect(await undoLastAction()).toBe(true)
            expect(triggers()).toEqual(expected)
            await expect.poll(() => target.querySelectorAll('[data-trigger-v2-index]').length).toBe(2)
        } finally {
            save.mockRestore()
            clearUndoHistory()
        }
    })

    test('renders every Lorebook V2 action in the action select', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const value: triggerscript[] = [
            {
                comment: '',
                type: 'manual',
                conditions: [],
                effect: [{ type: 'v2Header', code: '', indent: 0 }],
            },
            {
                comment: 'Test event',
                type: 'manual',
                conditions: [],
                effect: [],
            },
        ]

        mounted.push(mount(TriggerV2List, { target, props: { value } }))
        await tick()

        const trigger = target.querySelector<HTMLElement>('[data-trigger-v2-index="1"]')
        trigger?.querySelector<HTMLElement>('[data-disclosure-toggle]')?.click()
        await tick()
        trigger?.querySelector<HTMLButtonElement>(`button[aria-label="${language.add}"]`)?.click()
        await tick()

        const categorySelect = Array.from(trigger?.querySelectorAll<HTMLSelectElement>('select') ?? []).find(select =>
            Array.from(select.options).some(option => option.textContent?.trim() === 'Lorebook V2'),
        )
        const categoryPicker = categorySelect?.parentElement?.querySelector<HTMLElement>('[data-slot="select-trigger"]')
        expect(categoryPicker).toBeTruthy()
        categoryPicker!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        await tick()
        const lorebookOption = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
            option => option.textContent?.trim() === 'Lorebook V2',
        )
        expect(lorebookOption).toBeTruthy()
        lorebookOption!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
        await tick()

        const actionSelect = Array.from(trigger?.querySelectorAll<HTMLSelectElement>('select') ?? []).find(select =>
            Array.from(select.options).some(option => option.value === 'v2GetAllLorebooks'),
        )
        expect(Array.from(actionSelect?.options ?? []).map(option => option.value)).toEqual([
            '',
            'v2GetAllLorebooks',
            'v2GetLorebookByName',
            'v2GetLorebookByIndex',
            'v2CreateLorebook',
            'v2ModifyLorebookByIndex',
            'v2DeleteLorebookByIndex',
            'v2GetLorebookCountNew',
            'v2SetLorebookAlwaysActive',
        ])
    })

    test('shows imported effect values in summaries as text, not HTML', async () => {
        const target = document.createElement('div')
        document.body.appendChild(target)
        const payload = '<img src=x data-injected>'
        const value = [
            {
                comment: '',
                type: 'manual',
                conditions: [],
                effect: [{ type: 'v2Header', code: '', indent: 0 }],
            },
            {
                comment: 'Imported',
                type: 'manual',
                conditions: [],
                effect: [
                    {
                        type: 'v2SetVar',
                        operator: '=',
                        var: payload,
                        value: payload,
                        valueType: 'value',
                        indent: '0;" data-injected="',
                    },
                    { type: 'v2Comment', value: payload, indent: 0 },
                    { type: 'v2EndIndent', indent: '1"><img data-injected src=x>' },
                ],
            },
        ] as unknown as triggerscript[]
        mounted.push(mount(TriggerV2List, { target, props: { value } }))
        await tick()
        target.querySelector<HTMLElement>('[data-trigger-v2-index="1"] [data-disclosure-toggle]')!.click()
        await expect.poll(() => target.textContent).toContain(payload)

        expect(target.querySelector('[data-injected]')).toBeNull()
        expect(target.querySelector('img')).toBeNull()
    })
})
