<script lang="ts" module>
    type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'hsb'
    type ChannelFormat = Exclude<ColorFormat, 'hex'>
    type Hsva = { h: number; s: number; v: number; a: number }
    type Rgba = { r: number; g: number; b: number; a: number }
    type Hsla = { h: number; s: number; l: number; a: number }
    type InputEvent<E extends Event> = E & { currentTarget: HTMLInputElement }

    const FORMAT_OPTIONS = (['hex', 'rgb', 'hsl', 'hsb'] as const).map(format => ({
        value: format,
        label: format.toUpperCase(),
    }))
    const CHANNELS: Record<ChannelFormat, { label: string; max: number }[]> = {
        rgb: [
            { label: 'Red', max: 255 },
            { label: 'Green', max: 255 },
            { label: 'Blue', max: 255 },
        ],
        hsl: [
            { label: 'Hue', max: 360 },
            { label: 'Saturation', max: 100 },
            { label: 'Lightness', max: 100 },
        ],
        hsb: [
            { label: 'Hue', max: 360 },
            { label: 'Saturation', max: 100 },
            { label: 'Brightness', max: 100 },
        ],
    }
    const CHECKERBOARD = 'repeating-conic-gradient(#d4d4d4 0% 25%, #fff 0% 50%) 50% / 8px 8px'
    const HUE_GRADIENT =
        'linear-gradient(to right, #f00 0%, #ff0 16.667%, #0f0 33.333%, #0ff 50%, #00f 66.667%, #f0f 83.333%, #f00 100%)'
    const STEP = 1
    const LARGE_STEP = 10

    const HEX_REGEX = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
    const RGB_REGEX =
        /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)(?:[\s,/]+(\d*\.?\d+%?))?\s*\)$/i
    const hueFunctionRegex = (name: string) =>
        new RegExp(
            `^${name}a?\\(\\s*(\\d+(?:\\.\\d+)?)(?:deg)?[\\s,]+(\\d+(?:\\.\\d+)?)%?[\\s,]+(\\d+(?:\\.\\d+)?)%?(?:[\\s,/]+(\\d*\\.?\\d+%?))?\\s*\\)$`,
            'i',
        )
    const HSL_REGEX = hueFunctionRegex('hsl')
    const HSB_REGEX = hueFunctionRegex('hsb')

    const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
    const toHexByte = (value: number) => Math.round(value).toString(16).padStart(2, '0')
    const parseAlpha = (value: string | undefined) =>
        value === undefined ? 1 : clamp(value.endsWith('%') ? parseFloat(value) / 100 : parseFloat(value), 0, 1)

    function hsvaToRgba({ h, s, v, a }: Hsva): Rgba {
        const f = (n: number) => {
            const k = (n + h / 60) % 6
            return v / 100 - (v / 100) * (s / 100) * Math.max(0, Math.min(k, 4 - k, 1))
        }
        return { r: f(5) * 255, g: f(3) * 255, b: f(1) * 255, a }
    }

    function rgbaToHsva({ r, g, b, a }: Rgba): Hsva {
        const [red, green, blue] = [r / 255, g / 255, b / 255]
        const max = Math.max(red, green, blue)
        const delta = max - Math.min(red, green, blue)
        let h = 0
        if (delta !== 0) {
            if (max === red) h = ((green - blue) / delta) % 6
            else if (max === green) h = (blue - red) / delta + 2
            else h = (red - green) / delta + 4
        }
        return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : (delta / max) * 100, v: max * 100, a }
    }

    function hsvaToHsla({ h, s, v, a }: Hsva): Hsla {
        const sat = s / 100
        const val = v / 100
        const l = val * (1 - sat / 2)
        // saturation is undefined at black, so use its limit to keep it through hsl edits
        const sl = l === 0 ? sat / (2 - sat) : l === 1 ? 0 : (val - l) / Math.min(l, 1 - l)
        return { h, s: sl * 100, l: l * 100, a }
    }

    function hslaToHsva({ h, s, l, a }: Hsla): Hsva {
        const sat = s / 100
        const light = l / 100
        const v = light + sat * Math.min(light, 1 - light)
        const sv = v === 0 ? (2 * sat) / (1 + sat) : 2 * (1 - light / v)
        return { h, s: sv * 100, v: v * 100, a }
    }

    function parseColor(value: string): Hsva | undefined {
        const trimmed = value.trim()
        const hex = HEX_REGEX.exec(trimmed)?.[1]
        if (hex) {
            const full = hex.length <= 4 ? [...hex].map(char => char + char).join('') : hex
            const byte = (index: number) => parseInt(full.slice(index, index + 2), 16)
            return rgbaToHsva({ r: byte(0), g: byte(2), b: byte(4), a: full.length === 8 ? byte(6) / 255 : 1 })
        }
        const rgb = RGB_REGEX.exec(trimmed)
        if (rgb) {
            const channel = (index: number) => clamp(parseFloat(rgb[index]), 0, 255)
            return rgbaToHsva({ r: channel(1), g: channel(2), b: channel(3), a: parseAlpha(rgb[4]) })
        }
        const hueFunction = HSL_REGEX.exec(trimmed) ?? HSB_REGEX.exec(trimmed)
        if (!hueFunction) return undefined
        const h = parseFloat(hueFunction[1]) % 360
        const s = clamp(parseFloat(hueFunction[2]), 0, 100)
        const third = clamp(parseFloat(hueFunction[3]), 0, 100)
        const a = parseAlpha(hueFunction[4])
        return HSL_REGEX.test(trimmed) ? hslaToHsva({ h, s, l: third, a }) : { h, s, v: third, a }
    }

    function hasExplicitAlpha(value: string): boolean {
        const trimmed = value.trim()
        const hex = HEX_REGEX.exec(trimmed)?.[1]
        if (hex) return hex.length === 4 || hex.length === 8
        return [RGB_REGEX, HSL_REGEX, HSB_REGEX].some(regex => regex.exec(trimmed)?.[4] !== undefined)
    }

    function toHex(hsva: Hsva): string {
        const { r, g, b } = hsvaToRgba(hsva)
        const hex = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
        // judged on the 8-bit alpha so float noise like 0.9999999 stays opaque
        return Math.round(hsva.a * 255) === 255 ? hex : `${hex}${toHexByte(hsva.a * 255)}`
    }

    function getChannelValues(hsva: Hsva, format: ChannelFormat): number[] {
        if (format === 'rgb') {
            const { r, g, b } = hsvaToRgba(hsva)
            return [r, g, b].map(Math.round)
        }
        if (format === 'hsl') {
            const { h, s, l } = hsvaToHsla(hsva)
            return [h, s, l].map(Math.round)
        }
        return [hsva.h, hsva.s, hsva.v].map(Math.round)
    }

    function setChannelValue(hsva: Hsva, format: ChannelFormat, index: number, value: number): Hsva {
        if (format === 'hsb') return { ...hsva, [(['h', 's', 'v'] as const)[index]]: value }
        if (format === 'hsl') return hslaToHsva({ ...hsvaToHsla(hsva), [(['h', 's', 'l'] as const)[index]]: value })
        return rgbaToHsva({ ...hsvaToRgba(hsva), [(['r', 'g', 'b'] as const)[index]]: value })
    }

    // Hue is undefined for greys and saturation for black; keep them so dragging to black or white doesn't jump to red.
    function keepHueAndSaturation(previous: Hsva, next: Hsva): Hsva {
        const { r, g, b } = hsvaToRgba(next)
        if (next.v === 0) return { ...next, h: previous.h, s: previous.s }
        if (Math.round(r) === Math.round(g) && Math.round(g) === Math.round(b)) return { ...next, h: previous.h }
        return next
    }

    function draftField(
        display: () => string,
        apply: (text: string) => void,
        stepper?: { get: () => number; set: (value: number) => void },
    ) {
        // an applied draft may not change the color (invalid or no-op), so resync explicitly
        const reset = (input: HTMLInputElement) => {
            input.value = display()
        }
        const commit = (input: HTMLInputElement) => {
            if (input.value === display()) return
            apply(input.value)
            reset(input)
        }
        return {
            onblur: (event: InputEvent<FocusEvent>) => commit(event.currentTarget),
            onkeydown: (event: InputEvent<KeyboardEvent>) => {
                const input = event.currentTarget
                if (event.key === 'Enter') {
                    event.preventDefault()
                    commit(input)
                } else if (event.key === 'Escape' && input.value !== display()) {
                    // cancel the edit without also closing the popover
                    event.preventDefault()
                    event.stopPropagation()
                    reset(input)
                } else if (stepper && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                    event.preventDefault()
                    const typed = parseFloat(input.value)
                    const step = (event.shiftKey ? LARGE_STEP : STEP) * (event.key === 'ArrowUp' ? 1 : -1)
                    stepper.set((Number.isNaN(typed) ? stepper.get() : typed) + step)
                    reset(input)
                }
            },
        }
    }
</script>

<script lang="ts">
    import { untrack } from 'svelte'
    import { Popover, Slider } from 'bits-ui'
    import { language } from 'src/lang'
    import ChoiceGroup from './ChoiceGroup.svelte'
    import OverlayLayerRoot from './overlay/OverlayLayerRoot.svelte'

    interface Props {
        value?: string | null
        oninput?: () => void
        onchange?: () => void
    }

    let { value = $bindable(), oninput, onchange }: Props = $props()

    const color = $derived(value ?? '#000000')
    let hsva = $state.raw<Hsva>(untrack(() => parseColor(color)) ?? { h: 0, s: 0, v: 0, a: 1 })
    let format = $state<ColorFormat>('hex')
    let lastEmitted: string | undefined
    let edited = false

    function onOpenChange(open: boolean) {
        if (open || !edited) return
        edited = false
        onchange?.()
    }

    $effect(() => {
        const next = color
        untrack(() => {
            // only skip the echo of our own emit once, so an outside change back to that color still applies
            const isEcho = next === lastEmitted
            lastEmitted = undefined
            const parsed = isEcho ? undefined : parseColor(next)
            if (parsed) hsva = keepHueAndSaturation(hsva, parsed)
        })
    })

    // Only user edits write back, so opening the picker never rewrites stored values (e.g. `#FFF` -> `#ffffff`).
    function update(next: Partial<Hsva>) {
        hsva = { ...hsva, ...next }
        lastEmitted = toHex(hsva)
        value = lastEmitted
        edited = true
        oninput?.()
    }

    const currentColor = $derived(toHex(hsva))
    const opaqueColor = $derived(toHex({ ...hsva, a: 1 }))
    const hueColor = $derived(toHex({ h: hsva.h, s: 100, v: 100, a: 1 }))
    const hue = $derived(Math.round(hsva.h))
    const alpha = $derived(Math.round(hsva.a * 100))
    const saturation = $derived(Math.round(hsva.s))
    const brightness = $derived(Math.round(hsva.v))
    const areaValueText = $derived(`Saturation ${saturation}%, Brightness ${brightness}%`)

    // sliders snap to their step on mount; ignoring no-op sets keeps that from rewriting the value
    function setHue(h: number) {
        if (h !== hue) update({ h })
    }

    function setAlpha(a: number) {
        if (a !== alpha) update({ a: a / 100 })
    }

    function updateFromPointer(event: PointerEvent & { currentTarget: HTMLElement }) {
        const rect = event.currentTarget.getBoundingClientRect()
        update({
            s: clamp((event.clientX - rect.left) / rect.width, 0, 1) * 100,
            v: (1 - clamp((event.clientY - rect.top) / rect.height, 0, 1)) * 100,
        })
    }

    function onAreaPointerDown(event: PointerEvent & { currentTarget: HTMLElement }) {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.querySelector('input')?.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        updateFromPointer(event)
    }

    function onAreaKeyDown(event: KeyboardEvent) {
        const step = event.shiftKey ? LARGE_STEP : STEP
        const { s, v } = hsva
        const next: Record<string, Partial<Hsva>> = {
            ArrowLeft: { s: clamp(s - step, 0, 100) },
            ArrowRight: { s: clamp(s + step, 0, 100) },
            ArrowUp: { v: clamp(v + step, 0, 100) },
            ArrowDown: { v: clamp(v - step, 0, 100) },
            Home: { s: 0 },
            End: { s: 100 },
            PageUp: { v: clamp(v + LARGE_STEP, 0, 100) },
            PageDown: { v: clamp(v - LARGE_STEP, 0, 100) },
        }
        if (!next[event.key]) return
        event.preventDefault()
        update(next[event.key])
    }

    const hexField = draftField(
        () => toHex({ ...hsva, a: 1 }),
        text => {
            const parsed = parseColor(text)
            // the alpha has its own input, so a color without one keeps the current alpha
            if (parsed) update(keepHueAndSaturation(hsva, hasExplicitAlpha(text) ? parsed : { ...parsed, a: hsva.a }))
        },
    )

    function wholeNumberField(get: () => number, set: (value: number) => void, max: number, suffix = '') {
        const setClamped = (value: number) => set(Math.round(clamp(value, 0, max)))
        return draftField(
            () => `${get()}${suffix}`,
            text => {
                const parsed = parseFloat(text)
                if (!Number.isNaN(parsed)) setClamped(parsed)
            },
            { get, set: setClamped },
        )
    }

    function channelField(channelFormat: ChannelFormat, index: number) {
        return wholeNumberField(
            () => getChannelValues(hsva, channelFormat)[index],
            next => {
                if (next === getChannelValues(hsva, channelFormat)[index]) return
                const changed = setChannelValue(hsva, channelFormat, index, next)
                // rgb drops the hue for greys, hsl and hsb keep it
                update(channelFormat === 'rgb' ? keepHueAndSaturation(hsva, changed) : changed)
            },
            CHANNELS[channelFormat][index].max,
        )
    }

    const alphaField = wholeNumberField(() => alpha, setAlpha, 100, '%')
    const fieldClass =
        'risu-field-border h-8 w-full min-w-0 rounded-md bg-transparent px-2 font-mono text-xs text-maintext outline-none'
    const sliderClass = 'relative flex h-2 w-full touch-none items-center rounded-sm select-none'
    const thumbClass =
        'block size-4 rounded-full border-2 border-white shadow-md ring-1 ring-black/10 outline-hidden transition-transform focus-visible:scale-125'
</script>

<Popover.Root {onOpenChange}>
    <Popover.Trigger
        aria-label={language.colorPicker}
        class="block size-8 shrink-0 cursor-pointer rounded-md border-2 border-white transition-transform hover:scale-110 in-data-[color-scheme=light]:border-black"
        style="background: linear-gradient({color}, {color}), {CHECKERBOARD}"
    />
    <Popover.Portal>
        <OverlayLayerRoot interactive>
            <Popover.Content
                align="end"
                sideOffset={4}
                collisionPadding={8}
                class="risu-layer-overlay flex max-h-[var(--bits-popover-content-available-height)] w-64 flex-col gap-3 overflow-y-auto rounded-md border border-darkborderc bg-darkbg p-3 shadow-md outline-none"
            >
                <!-- Hidden range inputs give screen readers a slider per axis; arrows move in 2D, so one tab stop is enough. -->
                <div
                    role="group"
                    aria-label="Saturation and brightness"
                    class="group relative aspect-square w-full shrink-0 touch-none rounded-md select-none"
                    style:background="linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff,
                    transparent), {hueColor}"
                    onpointerdown={onAreaPointerDown}
                    onpointermove={event => {
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) updateFromPointer(event)
                    }}
                    onkeydown={onAreaKeyDown}
                >
                    <input
                        type="range"
                        class="sr-only"
                        min={0}
                        max={100}
                        step={1}
                        value={saturation}
                        aria-label="Saturation"
                        aria-valuetext={areaValueText}
                        oninput={event => update({ s: event.currentTarget.valueAsNumber })}
                    />
                    <input
                        type="range"
                        class="sr-only"
                        min={0}
                        max={100}
                        step={1}
                        tabindex={-1}
                        value={brightness}
                        aria-label="Brightness"
                        aria-orientation="vertical"
                        aria-valuetext={areaValueText}
                        oninput={event => update({ v: event.currentTarget.valueAsNumber })}
                    />
                    <div
                        class="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-md ring-1 ring-black/10 transition-transform group-has-[input:focus-visible]:scale-125"
                        style:left="{hsva.s}%"
                        style:top="{100 - hsva.v}%"
                        style:background-color={currentColor}
                    ></div>
                </div>

                <Slider.Root
                    type="single"
                    min={0}
                    max={360}
                    step={1}
                    bind:value={() => hue, setHue}
                    class={sliderClass}
                    style="background: {HUE_GRADIENT}"
                >
                    <Slider.Thumb index={0} aria-label="Hue" class={thumbClass} style="background-color: {hueColor}" />
                </Slider.Root>

                <Slider.Root
                    type="single"
                    min={0}
                    max={100}
                    step={1}
                    bind:value={() => alpha, setAlpha}
                    class={sliderClass}
                    style="background: linear-gradient(to right, transparent, {opaqueColor}), {CHECKERBOARD}"
                >
                    <Slider.Thumb
                        index={0}
                        aria-label="Alpha"
                        class={thumbClass}
                        style="background: linear-gradient({currentColor}, {currentColor}), {CHECKERBOARD}"
                    />
                </Slider.Root>

                <ChoiceGroup
                    variant="segment"
                    fullWidth
                    value={format}
                    options={FORMAT_OPTIONS}
                    onValueChange={next => (format = next as ColorFormat)}
                />

                <div class="grid grid-cols-4 gap-1.5">
                    {#if format === 'hex'}
                        <input
                            type="text"
                            spellcheck={false}
                            autocomplete="off"
                            aria-label="Color value"
                            class="{fieldClass} col-span-3"
                            value={toHex({ ...hsva, a: 1 })}
                            {...hexField}
                        />
                    {:else}
                        {@const channelFormat = format}
                        {#each CHANNELS[channelFormat] as channel, index (`${channelFormat}-${channel.label}`)}
                            <input
                                type="text"
                                inputmode="numeric"
                                autocomplete="off"
                                aria-label={channel.label}
                                class="{fieldClass} text-center"
                                value={getChannelValues(hsva, channelFormat)[index]}
                                {...channelField(channelFormat, index)}
                            />
                        {/each}
                    {/if}
                    <input
                        type="text"
                        inputmode="numeric"
                        autocomplete="off"
                        aria-label="Alpha"
                        class="{fieldClass} text-center"
                        value="{alpha}%"
                        {...alphaField}
                    />
                </div>
            </Popover.Content>
        </OverlayLayerRoot>
    </Popover.Portal>
</Popover.Root>
