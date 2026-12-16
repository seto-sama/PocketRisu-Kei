// @vitest-environment happy-dom

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { acceptCompletion, completionStatus, startCompletion, type CompletionSource } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'
import { mount, tick, unmount } from 'svelte'
import CBSCodeEditor from './CBSCodeEditor.svelte'
import { createImageTagCompletionSource } from 'src/ts/imageGeneration/imageTags'
import { installKeiClipboard, keiClipboard } from 'src/ts/clipboard/keiClipboard.svelte'
import { DBState } from 'src/ts/stores.svelte'

const mounted: unknown[] = []

beforeAll(() => {
    // Happy DOM dispatches selectionchange synchronously; browsers queue and coalesce it.
    const dispatchEvent = document.dispatchEvent.bind(document)
    let pending: ReturnType<typeof setTimeout> | undefined
    const dispatchSpy = vi.spyOn(document, 'dispatchEvent').mockImplementation(event => {
        if (event.type !== 'selectionchange' || event.eventPhase !== Event.NONE) return dispatchEvent(event)
        if (pending === undefined) {
            pending = setTimeout(() => {
                pending = undefined
                dispatchEvent(event)
            }, 0)
        }
        return true
    })
    return () => {
        clearTimeout(pending)
        dispatchSpy.mockRestore()
    }
})

async function render(value: string, options: { completionSource?: CompletionSource } = {}) {
    const target = document.createElement('div')
    document.body.appendChild(target)
    const onValueChange = vi.fn()
    const component = mount(CBSCodeEditor, {
        target,
        props: {
            value,
            wordWrap: true,
            onValueChange,
            ...options,
        },
    })
    mounted.push(component)
    await tick()

    const content = target.querySelector<HTMLElement>('[role="textbox"]')!
    const editor = EditorView.findFromDOM(content)!
    return { target, content, editor, onValueChange }
}

function openCompletions(content: HTMLElement, editor: EditorView, position = editor.state.doc.length) {
    editor.dispatch({ selection: { anchor: position } })
    content.focus()
    startCompletion(editor)
}

function optionWithLabel(target: HTMLElement, label: string) {
    return [...target.querySelectorAll<HTMLElement>('[role="option"]')].find(
        option => option.querySelector('.risu-completion-label')?.textContent === label,
    )
}

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
})

describe('CBSCodeEditor', () => {
    it('pastes Kei clipboard text at the selection and supports undo in Firefox', async () => {
        const NativeClipboardEvent = ClipboardEvent
        // Firefox ignores clipboardData supplied to the constructor.
        vi.stubGlobal(
            'ClipboardEvent',
            class extends NativeClipboardEvent {
                constructor(type: string, init: ClipboardEventInit = {}) {
                    super(type, { ...init, clipboardData: undefined })
                }
            },
        )
        DBState.db.keiClipboard = true
        keiClipboard.entries = [{ id: 'synthetic', text: 'Kei text', createdAt: 1, pinned: false }]
        const uninstall = installKeiClipboard()
        try {
            const { content, editor, onValueChange } = await render('before selected after')
            editor.dispatch({ selection: { anchor: 7, head: 15 } })
            content.focus()
            const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
            Object.defineProperty(paste, 'isTrusted', { value: true })
            content.dispatchEvent(paste)
            expect(onValueChange).toHaveBeenLastCalledWith('before Kei text after')

            content.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'z',
                    code: 'KeyZ',
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                }),
            )
            expect(onValueChange).toHaveBeenLastCalledWith('before selected after')
        } finally {
            uninstall()
            keiClipboard.entries = []
            vi.unstubAllGlobals()
        }
    })

    it('updates the editor selection when the user selects DOM text', async () => {
        const { content, editor } = await render('hello')
        content.focus()
        const text = content.querySelector('.cm-line')!.firstChild!
        const selection = document.getSelection()!
        selection.setBaseAndExtent(text, 1, text, 3)
        await vi.waitFor(() => {
            expect(editor.state.selection.main.from).toBe(1)
            expect(editor.state.selection.main.to).toBe(3)
        })
        expect(selection.toString()).toBe('el')
    })

    it('completes a Korean image tag prefix while preserving following prompt text', async () => {
        const { target, content, editor, onValueChange } = await render('1girl, (장발 out:1.2), blue eyes', {
            completionSource: createImageTagCompletionSource({
                search: async () => [{ name: 'long hair', category: 0, count: 100, description: '긴 머리, 장발' }],
            }),
        })
        openCompletions(content, editor, 10)
        await expect.poll(() => optionWithLabel(target, 'long hair')).toBeDefined()

        const option = optionWithLabel(target, 'long hair')!
        expect(option.querySelector('.risu-completion-detail')?.textContent).toContain('General')
        expect(option.querySelector('.risu-completion-description')?.textContent).toContain('긴 머리, 장발')
        await expect.poll(() => acceptCompletion(editor)).toBe(true)
        expect(editor.state.doc.toString()).toBe('1girl, (long hair, out:1.2), blue eyes')
        expect(editor.state.selection.main.head).toBe(editor.state.doc.toString().indexOf('out'))
        expect(onValueChange).toHaveBeenLastCalledWith('1girl, (long hair, out:1.2), blue eyes')
    })

    it('renders the alias and short hint when accepting an ordinary CBS completion', async () => {
        const { target, content, editor } = await render('{{ch tail')
        openCompletions(content, editor, 4)
        await expect.poll(() => optionWithLabel(target, 'char')).toBeDefined()

        const option = optionWithLabel(target, 'char')!
        expect(option.querySelector('.risu-completion-detail')?.textContent).toBe('bot')
        expect(option.querySelector('.risu-completion-description')?.textContent).toContain('selected character')
        expect(option.querySelector('.risu-completion-description')?.textContent).not.toContain('Usage::')
        await expect.poll(() => acceptCompletion(editor)).toBe(true)
        expect(editor.state.doc.toString()).toBe('{{char}} tail')
    })

    it('keeps completions open on list interaction, closes on input clicks or Escape, and reopens after typing', async () => {
        const { target, content, editor } = await render('{{ch')
        openCompletions(content, editor)
        await expect.poll(() => completionStatus(editor.state)).toBe('active')

        const list = target.querySelector<HTMLElement>('[role="listbox"]')!
        list.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        list.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
        expect(completionStatus(editor.state)).toBe('active')
        expect(document.activeElement).toBe(content)

        content.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        expect(completionStatus(editor.state)).toBeNull()
        editor.dispatch({ selection: { anchor: 4 } })
        content.click()
        expect(completionStatus(editor.state)).toBeNull()

        editor.dispatch({ changes: { from: 4, insert: 'a' }, selection: { anchor: 5 }, userEvent: 'input.type' })
        expect(editor.state.doc.toString()).toBe('{{cha')
        await expect.poll(() => completionStatus(editor.state)).toBe('active')

        content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        expect(completionStatus(editor.state)).toBeNull()
        expect(document.activeElement).toBe(content)
        expect(editor.state.doc.toString()).toBe('{{cha')
    })

    it('renders a short hint and accepts a CBS block completion', async () => {
        const { target, content, editor } = await render('{{#wh')
        openCompletions(content, editor)
        await expect.poll(() => optionWithLabel(target, '#when')).toBeDefined()

        const option = optionWithLabel(target, '#when')!
        expect(option.querySelector('.risu-completion-description')?.textContent).toContain(
            'logical, comparison, variable, and toggle operators',
        )
        expect(option.querySelector('.risu-completion-description')?.textContent).not.toContain('Usage::')
        await expect.poll(() => acceptCompletion(editor)).toBe(true)
        expect(editor.state.doc.toString()).toBe('{{#when ')
    })

    it('renders CBS highlighting and opens replace search with Ctrl+H', async () => {
        const { target, content } = await render('{{char}}')
        expect(target.querySelector('.cm-cbs-depth-1')?.textContent).toBe('{{char}}')

        content.focus()
        content.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'h',
                code: 'KeyH',
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            }),
        )
        await tick()

        expect(target.querySelector('input[name="search"]')).not.toBeNull()
        expect(target.querySelector('input[name="replace"]')).not.toBeNull()
        expect(target.querySelector('.risu-search-panel')).not.toBeNull()

        const replaceToggle = target.querySelector<HTMLButtonElement>('.risu-search-expand')!
        replaceToggle.click()
        expect(target.querySelector<HTMLDivElement>('.risu-search-replace-row')!.hidden).toBe(true)
        replaceToggle.click()

        const escapeEvent = new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            bubbles: true,
            cancelable: true,
        })
        content.dispatchEvent(escapeEvent)
        await tick()

        expect(escapeEvent.defaultPrevented).toBe(true)
        expect(target.querySelector('input[name="search"]')).toBeNull()
    })
})
