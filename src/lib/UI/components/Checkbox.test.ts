// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import Checkbox from './Checkbox.svelte'

afterEach(cleanupMounted)

describe('Checkbox', () => {
  it('toggles and reports its checked state', async () => {
    let changedTo: boolean | undefined
    const target = createTarget()
    mountTest(Checkbox, {
      target,
      props: {
        check: false,
        card: true,
        hiddenName: true,
        margin: false,
        onChange: checked => (changedTo = checked),
      },
    })
    await tick()
    const button = target.querySelector<HTMLButtonElement>('button')!
    button.click()
    await tick()
    expect(changedTo).toBe(true)
    expect(button.dataset.state).toBe('checked')
  })

  it('exposes mixed state and toggles from mixed to checked and unchecked', async () => {
    const changes: boolean[] = []
    const target = createTarget()
    mountTest(Checkbox, {
      target,
      props: { check: false, indeterminate: true, onChange: checked => changes.push(checked) },
    })
    await tick()
    const button = target.querySelector<HTMLElement>('[role="checkbox"]')!
    expect(button.getAttribute('aria-checked')).toBe('mixed')
    button.click()
    await tick()
    expect(button.getAttribute('aria-checked')).toBe('true')
    button.click()
    await tick()
    expect(button.getAttribute('aria-checked')).toBe('false')
    expect(changes).toEqual([true, false])
  })
})
