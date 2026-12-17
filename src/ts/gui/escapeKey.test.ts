// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestDialogCloseAction, requestEscapeAction } from './escapeKey'

afterEach(() => document.body.replaceChildren())

function focusedInput() {
  const input = document.createElement('input')
  document.body.appendChild(input)
  input.focus()
  return input
}

describe('Escape requests', () => {
  it('uses the focused control even when it stops event propagation', () => {
    const input = focusedInput()
    const cancelEdit = vi.fn((event: KeyboardEvent) => {
      event.stopPropagation()
      event.preventDefault()
    })
    input.addEventListener('keydown', cancelEdit)
    expect(requestEscapeAction()).toBe(true)
    expect(cancelEdit).toHaveBeenCalledOnce()
    expect(cancelEdit.mock.calls[0][0].key).toBe('Escape')
  })

  it('requests close through the topmost eligible action in a scope', () => {
    const scope = document.createElement('div')
    const first = document.createElement('button')
    const last = document.createElement('button')
    first.dataset.risuDialogClose = ''
    last.dataset.risuDialogClose = ''
    last.dataset.state = 'closed'
    const firstClose = vi.fn()
    const lastClose = vi.fn()
    first.addEventListener('click', firstClose)
    last.addEventListener('click', lastClose)
    scope.append(first, last)
    expect(requestDialogCloseAction(scope)).toBe(true)
    expect(firstClose).not.toHaveBeenCalled()
    expect(lastClose).toHaveBeenCalledOnce()
  })
})
