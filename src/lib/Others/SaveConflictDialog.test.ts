// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import SaveConflictDialog from './SaveConflictDialog.svelte'
import { language } from 'src/lang'
import { saveConflictState } from 'src/ts/storage/saveConflict.svelte'
import type { MergeConflict } from 'src/ts/storage/patchRebase'
import { presentSaveConflict } from 'src/ts/gui/saveConflictPresentation'

let component: ReturnType<typeof mount> | undefined

async function showDialog(
    items: MergeConflict[],
    { source, multiple = false }: { source?: unknown; multiple?: boolean } = {},
) {
    const target = document.createElement('div')
    document.body.appendChild(target)
    component = mount(SaveConflictDialog, { target })
    const complete = vi.fn()
    saveConflictState.current = {
        title: language.saveConflict.title,
        items: items.map((item, index) => presentSaveConflict(item, index, source)),
        multiple,
        complete,
    }
    await tick()
    return complete
}

function buttonsWithText(text: string) {
    return [...document.body.querySelectorAll('button')].filter(button => button.textContent?.trim() === text)
}

function checkboxesWithLabel(label: string) {
    return [...document.body.querySelectorAll<HTMLElement>(`[role="checkbox"][aria-label="${label}"]`)]
}

function headerCheckbox(label: string) {
    const result = checkboxesWithLabel(label)[0]
    expect(result, label).toBeDefined()
    return result!
}

afterEach(async () => {
    if (component) await unmount(component)
    component = undefined
    saveConflictState.current = null
    document.body.replaceChildren()
})

describe('SaveConflictDialog', () => {
    it('keeps save disabled until every conflict is selected and returns each side choice', async () => {
        const complete = await showDialog([
            { path: ['name'], base: 'Before', local: 'Mine', server: 'Theirs' },
            { path: ['description'], base: 'Before', local: 'My description', server: 'Their description' },
        ])

        const save = buttonsWithText(language.saveConflict.save)[0]
        expect(save?.disabled).toBe(true)
        expect(headerCheckbox(language.saveConflict.server).getAttribute('aria-checked')).toBe('false')
        expect(headerCheckbox(language.saveConflict.local).getAttribute('aria-checked')).toBe('false')

        const serverOptions = buttonsWithText(language.saveConflict.useServer)
        const localOptions = buttonsWithText(language.saveConflict.useLocal)
        serverOptions[0].click()
        await tick()
        expect(headerCheckbox(language.saveConflict.server).getAttribute('aria-checked')).toBe('mixed')
        localOptions[1].click()
        await tick()

        expect(headerCheckbox(language.saveConflict.server).getAttribute('aria-checked')).toBe('mixed')
        expect(headerCheckbox(language.saveConflict.local).getAttribute('aria-checked')).toBe('mixed')

        expect(save.disabled).toBe(false)
        save.click()
        expect(complete).toHaveBeenCalledWith(['server', 'local'])
    })

    it('selects the whole exclusive side when toggling a mixed header and clears it when checked', async () => {
        await showDialog([
            { path: ['name'], base: 'Before', local: 'Mine', server: 'Theirs' },
            { path: ['description'], base: 'Before', local: 'My description', server: 'Their description' },
        ])

        buttonsWithText(language.saveConflict.useServer)[0].click()
        await tick()
        const server = headerCheckbox(language.saveConflict.server)
        expect(server.getAttribute('aria-checked')).toBe('mixed')

        server.click()
        await tick()
        expect(server.getAttribute('aria-checked')).toBe('true')
        expect(document.body.querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(2)

        server.click()
        await tick()
        expect(server.getAttribute('aria-checked')).toBe('false')
        expect(document.body.querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(0)
    })

    it('allows none, either side, or both sides in multiple selection mode', async () => {
        const complete = await showDialog(
            [
                { path: ['name'], base: 'Before', local: 'Mine', server: 'Theirs' },
                { path: ['description'], base: 'Before', local: 'My description', server: 'Their description' },
            ],
            { multiple: true },
        )

        const save = buttonsWithText(language.saveConflict.save)[0]
        expect(save.disabled).toBe(false)
        const local = headerCheckbox(language.saveConflict.local)
        const server = headerCheckbox(language.saveConflict.server)
        local.click()
        await tick()
        expect(local.getAttribute('aria-checked')).toBe('true')
        server.click()
        await tick()
        expect(server.getAttribute('aria-checked')).toBe('true')
        const localRows = checkboxesWithLabel(language.saveConflict.local).slice(1)
        const serverRows = checkboxesWithLabel(language.saveConflict.server).slice(1)
        expect([...serverRows, ...localRows].map(box => box.getAttribute('aria-checked'))).toEqual([
            'true',
            'true',
            'true',
            'true',
        ])
        server.click()
        await tick()
        expect(server.getAttribute('aria-checked')).toBe('false')
        expect(local.getAttribute('aria-checked')).toBe('true')
        expect(serverRows.map(box => box.getAttribute('aria-checked'))).toEqual(['false', 'false'])
        expect(localRows.map(box => box.getAttribute('aria-checked'))).toEqual(['true', 'true'])
        save.click()
        expect(complete).toHaveBeenCalledWith(['local', 'local'])
    })

    it('updates multiple-mode header states as individual row checkboxes change', async () => {
        const complete = await showDialog(
            [
                { path: ['name'], base: 'Before', local: 'Mine', server: 'Theirs' },
                { path: ['description'], base: 'Before', local: 'My description', server: 'Their description' },
            ],
            { multiple: true },
        )

        const server = checkboxesWithLabel(language.saveConflict.server)
        const local = checkboxesWithLabel(language.saveConflict.local)
        expect(server.map(box => box.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
        expect(local.map(box => box.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])

        server[1].click()
        local[2].click()
        await tick()
        expect(server[0].getAttribute('aria-checked')).toBe('mixed')
        expect(local[0].getAttribute('aria-checked')).toBe('mixed')

        local[1].click()
        server[2].click()
        await tick()
        expect(server[0].getAttribute('aria-checked')).toBe('true')
        expect(local[0].getAttribute('aria-checked')).toBe('true')

        buttonsWithText(language.saveConflict.save)[0].click()
        expect(complete).toHaveBeenCalledWith(['both', 'both'])
    })

    it('allows submitting no selected side in multiple mode', async () => {
        const complete = await showDialog([{ path: ['name'], base: 'Before', local: 'Mine', server: 'Theirs' }], {
            multiple: true,
        })

        const save = buttonsWithText(language.saveConflict.save)[0]
        expect(save.disabled).toBe(false)
        save.click()
        expect(complete).toHaveBeenCalledWith([null])
    })

    it('distinguishes deletion from an empty string and renders HTML-like text as text', async () => {
        const unsafeText = '<img src=x onerror=alert(1)>'
        await showDialog([
            { path: ['description'], base: 'Before', local: '', server: undefined },
            { path: ['name'], base: 'Before', local: unsafeText, server: 'Plain text' },
        ])

        expect(document.body.textContent).toContain(language.saveConflict.deleted)
        await expect.poll(() => document.body.textContent).toContain(language.saveConflict.empty)
        await expect.poll(() => document.body.textContent).toContain(unsafeText)
        expect(document.body.querySelector('img')).toBeNull()
    })

    it('shows one context line and expands hidden context without changing the selected version', async () => {
        const server = [
            'Hidden start',
            'Earlier context',
            'Context before',
            'Server change',
            'Context after',
            'Later context',
            'Hidden end',
        ]
        const local = [...server]
        local[3] = 'Local change'
        const complete = await showDialog([
            { path: ['note'], base: 'Before', local: local.join('\n'), server: server.join('\n') },
        ])
        await expect.poll(() => document.body.textContent).toContain('Server change')

        expect(document.body.textContent).toContain('Context before')
        expect(document.body.textContent).toContain('Context after')
        expect(document.body.textContent).not.toContain('Earlier context')
        expect(document.body.textContent).not.toContain('Later context')

        buttonsWithText(language.saveConflict.useLocal)[0].click()
        const expand = document.body.querySelector<HTMLButtonElement>(
            `button[title="${language.promptDiff.expandHiddenLines}"]`,
        )!
        expand.click()
        await tick()

        expect(document.body.textContent).toContain('Hidden start')
        expect(document.body.textContent).toContain('Earlier context')
        expect(document.body.textContent).not.toContain('Later context')
        buttonsWithText(language.saveConflict.save)[0].click()
        expect(complete).toHaveBeenCalledWith(['local'])
    })

    it('uses translated field names and keeps message names and roles outside the compared body', async () => {
        const source = { message: [{ chatId: 'message', name: 'Speaker', role: 'char', data: 'My message' }] }
        await showDialog(
            [
                { path: ['note'], base: 'Before', local: 'My note', server: 'Server note' },
                { path: ['savedToggleValues', 'toggle_prompt'], base: 'A', local: 'B', server: 'C' },
                { path: ['description'], base: 'Before', local: 'My description', server: 'Server description' },
                {
                    path: ['message', { key: 'chatId', value: 'message' }],
                    base: {},
                    local: source.message[0],
                    server: { ...source.message[0], data: 'Server message', disabled: true },
                },
            ],
            { source },
        )
        await expect.poll(() => document.body.textContent).toContain('Server message')

        expect(document.body.textContent).toContain(language.authorNote)
        expect(document.body.textContent).toContain(`${language.toggleBindingLabel} › ${language.prompt}`)
        expect(document.body.textContent).toContain(language.description)
        expect(document.body.textContent).toContain('Speaker')
        expect(document.body.textContent).toContain(language.character)
        expect(document.body.textContent).toContain(language.disabled)
        expect(document.body.textContent).not.toContain(`${language.saveConflict.data}:`)
        expect(document.body.textContent).not.toContain('"role"')
        expect(document.body.textContent).not.toContain('"chatId"')
    })
})
