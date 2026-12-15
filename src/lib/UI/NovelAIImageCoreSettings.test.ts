// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import NovelAIImageCoreSettings from './NovelAIImageCoreSettingsHarness.test.svelte'

let component: ReturnType<typeof mount>

afterEach(async () => {
    if (component) await unmount(component)
    document.body.replaceChildren()
})

const highConfig = {
    width: 1216,
    height: 832,
    steps: 23,
    sampler: 'k_euler',
    cfg_rescale: 0.7,
    scale: 6,
    noise_schedule: 'karras',
}

async function mountSettings(model: string) {
    const settings = {
        NAIImgModel: model,
        NAIImgSizePreset: 'normal' as const,
        NAIImgOrientation: 'landscape' as const,
        NAIImgConfig: highConfig,
    }
    component = mount(NovelAIImageCoreSettings, { target: document.body, props: { settings } })
    await tick()
}

const saved = () => JSON.parse(document.querySelector('[data-testid="settings"]')!.textContent!)
const effortSelect = () =>
    [...document.querySelectorAll('select')].find(select =>
        [...select.options].some(option => option.value === 'medium'),
    )
const shown = () => ({
    sampler: [...document.querySelectorAll('select')].map(select => select.value).find(value => value.startsWith('k_')),
    numbers: [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')].map(input => Number(input.value)),
    disabledSliders: document.querySelectorAll('[data-slot="slider"][data-disabled]').length,
})

async function chooseEffort(value: 'high' | 'medium') {
    const select = effortSelect()!
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await tick()
}

it('shows the fixed Medium values without overwriting the saved High settings', async () => {
    await mountSettings('nai-diffusion-5-full')
    expect(shown()).toEqual({ sampler: 'k_euler', numbers: [23, 6, 0.7], disabledSliders: 0 })

    await chooseEffort('medium')
    expect(saved()).toMatchObject({ NAIImgModel: 'nai-diffusion-5-full-medium', NAIImgConfig: highConfig })
    expect(shown()).toEqual({ sampler: 'k_euler_ancestral', numbers: [14, 6, 0], disabledSliders: 2 })

    await chooseEffort('high')
    expect(saved()).toMatchObject({ NAIImgModel: 'nai-diffusion-5-full', NAIImgConfig: highConfig })
    expect(shown()).toEqual({ sampler: 'k_euler', numbers: [23, 6, 0.7], disabledSliders: 0 })
})

it('offers the effort level only for V5 Full', async () => {
    await mountSettings('nai-diffusion-5-curated')
    expect(effortSelect()).toBeUndefined()
})
