// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import { language } from 'src/lang'
import ColorInput from './ColorInput.svelte'

afterEach(cleanupMounted)

async function openPicker(value: string) {
  const props = $state({ value, onchange: vi.fn() })
  const target = createTarget()
  mountTest(ColorInput, { target, props })
  await tick()
  target.querySelector<HTMLButtonElement>('button')!.click()
  await expect.poll(() => document.querySelector('[role="dialog"]')).not.toBeNull()
  await tick()
  return props
}

const sliderThumb = (label: string) => document.querySelector<HTMLElement>(`[role="slider"][aria-label="${label}"]`)!
const field = (label: string) =>
  document.querySelector<HTMLInputElement>(`[role="dialog"] input[type="text"][aria-label="${label}"]`)!

async function type(label: string, text: string) {
  field(label).value = text
  await press(field(label), 'Enter')
}

async function selectFormat(label: string) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
  buttons.find(button => button.textContent?.trim() === label)!.click()
  await tick()
}

async function press(element: HTMLElement, key: string) {
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await tick()
}

describe('ColorInput', () => {
  it.each(['#A13', '#00F', '#FFF', '#0000000A'])('leaves a stored %s alone until the user edits it', async value => {
    const props = await openPicker(value)
    expect(props.value).toBe(value)
    await press(field('HEX'), 'Enter')
    expect(props.value).toBe(value)
  })

  it('stores hex after moving a slider', async () => {
    const props = await openPicker('#9b1b30')
    await press(sliderThumb(language.colorAlpha), 'Home')
    expect(props.value).toBe('#9b1b3000')
    await press(sliderThumb(language.colorAlpha), 'End')
    expect(props.value).toBe('#9b1b30')
  })

  it('accepts any notation in the hex field, keeps the alpha and reverts an invalid one', async () => {
    const props = await openPicker('#9b1b3080')
    await type('HEX', 'hsl(350 70% 36%)')
    expect(props.value).toBe('#9c1c3180')
    await type('HEX', 'nope')
    expect(props.value).toBe('#9c1c3180')
    expect(field('HEX').value).toBe('#9c1c31')
  })

  it.each([
    ['RGB', 'B', '128', '#9b1b80'],
    ['HSL', 'H', '240', '#1b1b9b'],
    ['OKLCH', 'C', '0', '#555555'],
    ['OKLCH', language.colorAlpha, '50', '#9b1b3080'],
  ])('stores hex after editing %s %s', async (format, label, text, expected) => {
    const props = await openPicker('#9b1b30')
    await selectFormat(format)
    await type(label, text)
    expect(props.value).toBe(expected)
  })

  it('replaces the whole color when one is pasted into any field', async () => {
    const props = await openPicker('#9b1b3080')
    const paste = async (label: string, text: string) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
      field(label).dispatchEvent(event)
      await tick()
      return event.defaultPrevented
    }
    await selectFormat('RGB')
    expect(await paste('G', 'hsl(350deg 70.00% 36.00%);')).toBe(true)
    expect(props.value).toBe('#9c1c3180')
    expect(['R', 'G', 'B'].map(label => field(label).value)).toEqual(['156', '28', '49'])
    expect(await paste(language.colorAlpha, '#5e0f1d40')).toBe(true)
    expect(props.value).toBe('#5e0f1d40')
    expect(await paste('G', '128')).toBe(false)
    expect(props.value).toBe('#5e0f1d40')
  })

  it('remembers an HSL hue typed on a grey', async () => {
    const props = await openPicker('#808080')
    await selectFormat('HSL')
    await type('H', '350')
    await type(language.colorAlpha, '50')
    await type('S', '70')
    await type('L', '36')
    expect(props.value).toBe('#9c1c3180')
  })

  it('drops a draft on the first Escape, then closes and reports the edit once', async () => {
    const props = await openPicker('#9b1b30')
    await type('HEX', '#9c1c31')
    field('HEX').value = '#5e0f1d'
    await press(field('HEX'), 'Escape')
    expect(field('HEX').value).toBe('#9c1c31')
    expect(props.onchange).not.toHaveBeenCalled()
    await press(field('HEX'), 'Escape')
    await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull()
    expect(props.value).toBe('#9c1c31')
    expect(props.onchange).toHaveBeenCalledOnce()
  })
})
