<script lang="ts" module>
  type ColorFormat = 'hex' | ChannelFormat
  const FORMAT_OPTIONS = ['hex', 'rgb', 'hsl', 'oklch'].map(format => ({ value: format, label: format.toUpperCase() }))
  const CHECKERBOARD = 'repeating-conic-gradient(#d4d4d4 0% 25%, #fff 0% 50%) 50% / 8px 8px'
  const GRADIENT_STEPS = 24
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import { Popover, Slider } from 'bits-ui'
  import { language } from 'src/lang'
  import {
    BLACK,
    clamp,
    colorChannels,
    formatHex,
    fromChannels,
    parseColor,
    toChannels,
    type ChannelFormat,
    type PickerColor,
    type Triple,
  } from 'src/ts/gui/color'
  import ChoiceGroup from './ChoiceGroup.svelte'
  import OverlayLayerRoot from './overlay/OverlayLayerRoot.svelte'

  interface Props {
    value?: string | null
    onchange?: () => void
  }
  let { value = $bindable(), onchange }: Props = $props()
  const color = $derived(value ?? '#000000')
  let picked = $state.raw(untrack(() => parseColor(color)) ?? BLACK)
  let format = $state<ColorFormat>('hex')
  let lastEmitted: string | undefined
  let edited = false
  const opaque = $derived(formatHex({ ...picked, alpha: 100 }))
  // HSL loses the hue of greys, so typed values stand until the color changes some other way.
  let typed = $state.raw<{ opaque: string; format: ChannelFormat; values: Triple }>()
  const sliders = $derived([
    { key: 'hue', label: language.colorHue, max: 360, unit: '°' },
    { key: 'chroma', label: language.colorChroma, max: 100, unit: '%' },
    { key: 'lightness', label: language.colorLightness, max: 100, unit: '%' },
    { key: 'alpha', label: language.colorAlpha, max: 100, unit: '%' },
  ] as const)

  function onOpenChange(open: boolean) {
    if (open || !edited) return
    edited = false
    onchange?.()
  }
  $effect(() => {
    const next = color
    untrack(() => {
      // Skip our own emit only once, so an outside change back to that color still applies.
      const isEcho = next === lastEmitted
      lastEmitted = undefined
      if (!isEcho) picked = parseColor(next, { ...picked, alpha: 100 }) ?? picked
    })
  })

  function update(next: PickerColor) {
    picked = next
    lastEmitted = formatHex(next)
    value = lastEmitted
    edited = true
  }

  // Sliders snap to their step on mount; that must not rewrite the stored value.
  function setChannel(key: keyof PickerColor, next: number) {
    if (next !== Math.round(picked[key])) update({ ...picked, [key]: next })
  }

  function gradient(key: keyof PickerColor, max: number) {
    const stops = Array.from({ length: GRADIENT_STEPS + 1 }, (_, step) =>
      formatHex({ ...picked, alpha: 100, [key]: (step / GRADIENT_STEPS) * max }),
    )
    const layers = `linear-gradient(to right, ${stops.join(', ')})`
    // Under an opaque gradient the checkerboard would bleed through at the rounded ends.
    return key === 'alpha' ? `${layers}, ${CHECKERBOARD}` : layers
  }

  function channelValues(channelFormat: ChannelFormat): Triple {
    return typed?.opaque === opaque && typed.format === channelFormat ? typed.values : toChannels(picked, channelFormat)
  }

  function applyChannel(channelFormat: ChannelFormat, index: number, text: string) {
    const next = parseFloat(text)
    if (Number.isNaN(next)) return
    const values: Triple = [...channelValues(channelFormat)]
    values[index] = clamp(next, 0, colorChannels[channelFormat][index].max)
    update(fromChannels(channelFormat, values, picked))
    if (channelFormat !== 'oklch') typed = { opaque, format: channelFormat, values }
  }

  function applyColor(text: string) {
    const parsed = parseColor(text, picked)
    if (parsed) update(parsed)
    return !!parsed
  }

  function applyAlpha(text: string) {
    const next = parseFloat(text)
    if (!Number.isNaN(next)) setChannel('alpha', Math.round(clamp(next, 0, 100)))
  }

  // Bare digits stay a normal paste: `128` is also valid hex.
  function onFieldPaste(event: ClipboardEvent & { currentTarget: HTMLInputElement }, display: () => string) {
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!/[#(]/.test(text) || !applyColor(text)) return
    event.preventDefault()
    event.currentTarget.value = display()
  }

  function commitField(input: HTMLInputElement, display: () => string, apply: (text: string) => unknown) {
    if (input.value !== display()) apply(input.value)
    // Svelte leaves the draft in place when the displayed value ends up unchanged.
    input.value = display()
  }

  function onFieldKeyDown(
    event: KeyboardEvent & { currentTarget: HTMLInputElement },
    display: () => string,
    apply: (text: string) => unknown,
    step: number | undefined,
  ) {
    const input = event.currentTarget
    if (event.key === 'Enter') {
      event.preventDefault()
      commitField(input, display, apply)
    } else if (event.key === 'Escape' && input.value !== display()) {
      // Cancel the edit without also closing the popover.
      event.preventDefault()
      event.stopPropagation()
      input.value = display()
    } else if (step && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      const change = step * (event.shiftKey ? 10 : 1) * (event.key === 'ArrowUp' ? 1 : -1)
      apply(String(parseFloat(input.value) + change))
      input.value = display()
    }
  }
</script>

{#snippet field(label: string, display: string, apply: (text: string) => unknown, step?: number)}
  <input
    type="text"
    inputmode={step ? 'decimal' : undefined}
    spellcheck={false}
    autocomplete="off"
    aria-label={label}
    class={[
      'risu-field-border h-8 w-full min-w-0 rounded-md bg-transparent px-1 font-mono text-xs text-maintext outline-none',
      step ? 'text-center' : 'col-span-3 px-2',
    ]}
    value={display}
    onblur={event => commitField(event.currentTarget, () => display, apply)}
    onpaste={event => onFieldPaste(event, () => display)}
    onkeydown={event => onFieldKeyDown(event, () => display, apply, step)}
  />
{/snippet}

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
        {#each sliders as { key, label, max, unit } (key)}
          {const current = $derived(Math.round(picked[key]))}
          <div class="flex flex-col gap-2 text-xs">
            <div class="flex justify-between">
              <span class="text-maintext">{label}</span>
              <span class="text-subtext tabular-nums">{current}{unit}</span>
            </div>
            <Slider.Root
              type="single"
              min={0}
              {max}
              step={1}
              bind:value={() => current, next => setChannel(key, next)}
              class="relative flex h-2 w-full touch-none items-center rounded-sm select-none"
              style="background: {gradient(key, max)}"
            >
              <Slider.Thumb
                index={0}
                aria-label={label}
                class="block size-4 rounded-full border-2 border-white shadow-md ring-1 ring-black/10 outline-hidden transition-transform focus-visible:scale-125"
                style="background-color: {opaque}"
              />
            </Slider.Root>
          </div>
        {/each}

        <ChoiceGroup
          variant="segment"
          fullWidth
          value={format}
          options={FORMAT_OPTIONS}
          onValueChange={next => (format = next as ColorFormat)}
        />
        <div class="grid grid-cols-4 gap-1.5">
          {#if format === 'hex'}
            {@render field('HEX', opaque, applyColor)}
          {:else}
            {const channelFormat = $derived(format)}
            {#each colorChannels[channelFormat] as { label, step, digits }, index (`${channelFormat}-${label}`)}
              {@render field(
                label,
                String(Number(channelValues(channelFormat)[index].toFixed(digits))),
                text => applyChannel(channelFormat, index, text),
                step,
              )}
            {/each}
          {/if}
          {@render field(language.colorAlpha, `${Math.round(picked.alpha)}%`, applyAlpha, 1)}
        </div>
      </Popover.Content>
    </OverlayLayerRoot>
  </Popover.Portal>
</Popover.Root>
