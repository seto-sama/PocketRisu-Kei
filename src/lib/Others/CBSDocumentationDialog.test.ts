// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import CBSDocumentationDialog from './CBSDocumentationDialog.svelte'

vi.mock('src/ts/parser/htmlSanitize', () => ({
    parseMarkdownSafe: (text: string) => text,
}))

vi.mock('src/ts/cbsDocumentation', () => ({
    getCBSDocumentation: () => [
        { name: 'getvar', description: 'Reads a chat variable.', aliases: ['gv'] },
        { name: 'random', description: 'Picks a random item.', aliases: [] },
    ],
}))

let component: unknown

afterEach(async () => {
    if (component) await unmount(component as never)
    component = undefined
    document.body.replaceChildren()
})

test('lists CBS documentation and filters it by alias', async () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    component = mount(CBSDocumentationDialog, { target, props: { open: true } })
    await tick()
    const names = () => Array.from(document.querySelectorAll('[role="dialog"] h3'), heading => heading.textContent)

    expect(names()).toEqual(['getvar', 'random'])

    const search = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
    search.value = 'gv'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()

    expect(names()).toEqual(['getvar'])
})
