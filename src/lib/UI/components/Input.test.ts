// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import NumberInput from './NumberInput.svelte'
import Input from './Input.svelte'
import { popUpEditorStore } from 'src/ts/stores.svelte'

afterEach(async () => {
  vi.useRealTimers()
  await cleanupMounted()
  popUpEditorStore.open = false
  popUpEditorStore.onCommit = null
})

describe('buffered inputs', () => {
  it('keeps intermediate number text local and commits once on blur', async () => {
    const onCommit = vi.fn()
    const root = createTarget()
    mountTest(NumberInput, { target: root, props: { value: 512, onCommit } })
    await tick()
    const input = root.querySelector<HTMLInputElement>('input')!
    input.focus()
    for (const value of ['1', '10', '102', '1024']) {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(input.value).toBe('1024')
    expect(onCommit).not.toHaveBeenCalled()
    input.blur()
    await tick()
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith(1024)
  })

  it('buffers persisted text fields until blur', async () => {
    const oncommit = vi.fn()
    const root = createTarget()
    mountTest(Input, { target: root, props: { value: 'old', commitMode: 'blur', oncommit } })
    await tick()
    const input = root.querySelector<HTMLInputElement>('input')!
    input.focus()
    input.value = 'new value'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(oncommit).not.toHaveBeenCalled()
    input.blur()
    await tick()
    expect(oncommit).toHaveBeenCalledOnce()
    expect(oncommit).toHaveBeenCalledWith('new value')
  })
})
