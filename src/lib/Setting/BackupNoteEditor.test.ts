// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import BackupNoteEditor from './BackupNoteEditor.svelte'

afterEach(cleanupMounted)

describe('BackupNoteEditor', () => {
  it('renders as a portal dialog and submits the edited note', async () => {
    const target = createTarget()
    const onSave = vi.fn().mockResolvedValue(undefined)
    mountTest(BackupNoteEditor, { target, props: { open: true, value: 'Before', onSave } })
    await tick()
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    const input = dialog?.querySelector<HTMLInputElement>('input')
    expect(dialog?.parentElement).toBe(document.body)
    expect(input?.value).toBe('Before')
    input!.value = 'After'
    input!.dispatchEvent(new InputEvent('input', { bubbles: true }))
    await tick()
    const buttons = dialog!.querySelectorAll<HTMLButtonElement>('button')
    buttons[buttons.length - 1].click()
    await tick()
    expect(onSave).toHaveBeenCalledWith('After')
  })

  it('focuses the note input so Enter submits an empty note when the dialog opens', async () => {
    const target = createTarget()
    const onSave = vi.fn().mockResolvedValue(undefined)
    mountTest(BackupNoteEditor, { target, props: { open: true, value: '', onSave } })
    await tick()
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')
    expect(document.activeElement).toBe(input)
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await tick()
    expect(onSave).toHaveBeenCalledWith('')
  })
})
