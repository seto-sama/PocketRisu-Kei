// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import ColorInput from './ColorInput.svelte'

afterEach(cleanupMounted)

async function openPicker(value: string) {
  const props = $state({ value, oninput: vi.fn(), onchange: vi.fn() })
  const target = createTarget()
  mountTest(ColorInput, { target, props })
  await tick()
  target.querySelector<HTMLButtonElement>('button')!.click()
  await expect.poll(() => document.querySelector('[role="dialog"]')).not.toBeNull()
  await tick()
  return props
}

async function commitChannel(label: string, channel: string) {
  const input = document.querySelector<HTMLInputElement>(`[role="dialog"] input[aria-label="${label}"]`)!
  input.value = channel
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await tick()
}

async function selectFormat(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    item => item.textContent?.trim() === label,
  )!
  button.click()
  await tick()
}

describe('ColorInput', () => {
  it.each([
    ['RGB', 'Blue', '128', '#ffaa80'],
    ['HSL', 'Hue', '240', '#0000ff'],
    ['HSB', 'Hue', '120', '#00ff00'],
  ])('stores hex after editing a %s channel', async (format, label, channel, expected) => {
    const props = await openPicker('#ffaa00')
    await selectFormat(format)
    await commitChannel(label, channel)
    expect(props.value).toBe(expected)
  })
})
