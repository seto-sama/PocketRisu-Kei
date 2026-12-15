// @vitest-environment happy-dom
import { mount, tick, unmount } from 'svelte'
import { expect, it, onTestFinished } from 'vitest'
import { language } from 'src/lang'
import { comparePromptCards, type PromptCard } from 'src/ts/gui/promptDiff'
import type { PromptDiffPrefs } from 'src/ts/storage/database.svelte'
import PromptDiffView from './PromptDiffView.svelte'

const card = (name: string, body: string): PromptCard => ({ type: 'plain', name, header: 'Header', body })

async function mountDiff(before: PromptCard[], after: PromptCard[], prefs: PromptDiffPrefs) {
    const result = await comparePromptCards(before, after, prefs.diffStyle, new AbortController().signal)
    const target = document.createElement('div')
    const component = mount(PromptDiffView, { target, props: { result: result!, prefs } })
    onTestFinished(() => unmount(component))
    return target
}

it('expands only the selected block in side-by-side view', async () => {
    const blocks = (value: string) => [card('A', 'first context\n' + value), card('B', 'other context\n' + value)]
    const target = await mountDiff(blocks('old'), blocks('new'), {
        diffStyle: 'intraline',
        viewStyle: 'split',
        formatStyle: 'card',
        isGrouped: false,
        showOnlyChanges: true,
        contextRadius: 0,
    })
    expect(target.textContent).toContain('old')
    expect(target.textContent).toContain('new')
    expect(target.textContent).not.toContain('context')
    target.querySelector<HTMLButtonElement>(`button[title="${language.promptDiff.expandHiddenLines}"]`)!.click()
    await tick()
    expect(target.textContent).toContain('first context')
    expect(target.textContent).not.toContain('other context')
})

it('groups consecutive replacements in the full prompt without losing empty lines', async () => {
    const target = await mountDiff([card('A', 'alpha\nbeta')], [card('A', 'gamma\n')], {
        diffStyle: 'line',
        viewStyle: 'unified',
        formatStyle: 'raw',
        isGrouped: true,
        showOnlyChanges: false,
        contextRadius: 0,
    })
    expect(target.textContent).toMatch(/alpha\s+beta\s*gamma/)
    expect(target.textContent).toContain(language.promptDiff.emptyLine)
})
