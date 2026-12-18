// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import Harness from './PresetPickerHarness.test.svelte'
import { language } from 'src/lang'

vi.mock('src/ts/alert.svelte', () => ({
  alertConfirm: vi.fn(async () => true),
  alertConfirmMulti: vi.fn(async () => 0),
  alertInput: vi.fn(),
}))
vi.mock('src/ts/util', () => ({ sortableOptions: {} }))
vi.mock('src/ts/parser/htmlSanitize', () => ({ parseMarkdownSafe: (text: string) => text }))

afterEach(cleanupMounted)

async function search(query: string) {
  const input = document.querySelector<HTMLInputElement>('section input')!
  input.value = query
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}

describe('preset picker binding choice', () => {
  it('filters none by search and category and suppresses empty notices when it is available', async () => {
    const onSelect = vi.fn()
    const onSelectNone = vi.fn()
    mountTest(Harness, { target: document.body, props: { onSelect, onSelectNone } })
    await tick()
    const none = document.querySelector<HTMLButtonElement>('[data-preset-select-none]')!
    expect(none).toBeTruthy()
    await search('no-match')
    expect(document.querySelector('.preset-picker-item')).toBeNull()
    expect(document.querySelector('[data-preset-select-none]')).toBeNull()
    expect(document.querySelector('[data-slot="empty-state"]')).toBeTruthy()
    expect(onSelect).not.toHaveBeenCalled()
    await search('  바인딩  ')
    expect(document.querySelector('.preset-picker-item')).toBeNull()
    expect(document.querySelector('[data-slot="empty-state"]')).toBeNull()
    document.querySelector<HTMLButtonElement>('[data-preset-select-none]')!.click()
    expect(onSelectNone).toHaveBeenCalledOnce()
    await search('')
    const folder = Array.from(document.querySelectorAll<HTMLElement>('aside [role="button"]')).find(element =>
      element.textContent?.includes('Empty folder'),
    )!
    folder.click()
    await tick()
    expect(document.querySelector('.preset-picker-item')).toBeNull()
    expect(document.querySelector('[data-preset-select-none]')).toBeNull()
    expect(document.querySelector('[data-slot="empty-state"]')).toBeTruthy()
    await search('바인딩')
    expect(document.querySelector('[data-preset-select-none]')).toBeNull()
    const uncategorized = Array.from(document.querySelectorAll<HTMLButtonElement>('aside button')).find(element =>
      element.textContent?.includes(language.presetUncategorized),
    )!
    uncategorized.click()
    await tick()
    expect(document.querySelector('[data-preset-select-none]')).toBeTruthy()
    expect(document.querySelector('[data-slot="empty-state"]')).toBeNull()
    await search('no-match')
    expect(document.querySelector('[data-preset-select-none]')).toBeNull()
    expect(document.querySelector('[data-slot="empty-state"]')).toBeTruthy()
  })
})
