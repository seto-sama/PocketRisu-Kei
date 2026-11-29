<script lang="ts">
    import { Slider as SliderPrimitive } from 'bits-ui';
    import { cn } from 'src/lib/utils';
    import { language } from 'src/lang';

    interface Props {
        value?: number;
        min?: number;
        max?: number;
        step?: number;
        // Decimal places shown in the editable number input.
        fixed?: number;
        disabled?: boolean;
        showInput?: boolean;
        inputWidth?: string;
        placeholder?: string;
        className?: string;
        // Replaces the editable input with a formatted read-only label.
        format?: (value: number) => string;
    }

    let {
        value = $bindable(),
        min = 0,
        max = 100,
        step = 1,
        fixed,
        disabled = false,
        showInput = true,
        inputWidth = 'w-20',
        placeholder,
        className = '',
        format,
    }: Props = $props();

    const inputPlaceholder = $derived(placeholder ?? language.disabled ?? '—');

    // The input can store values outside the thumb's range.
    function getClampedValue() {
        const current = value;
        return typeof current === 'number' ? Math.min(max, Math.max(min, current)) : min;
    }

    // Coarsen drag steps on wide ranges to reduce updates. The input keeps the configured step.
    const sliderStep = $derived.by(() => {
        if (step <= 0) return 1;
        const range = max - min;
        if (range <= 0) return step;
        const numSteps = range / step;
        if (numSteps <= 500) return step;
        const target = range / 100;
        const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
        const rounded = Math.round(target / magnitude) * magnitude;
        return Math.max(step, rounded);
    });

    // Seed before mount so bits-ui cannot clamp a placeholder and overwrite the bound default.
    let internal = $state(getClampedValue());

    // Accept thumb interaction so bits-ui's programmatic snapping cannot replace precise typed values.
    // Reset on window release because focus can leave the slider before keyup.
    let sliderActive = $state(false);

    $effect(() => {
        const v = getClampedValue();
        // A snap moves the thumb at most half a step, so this threshold prevents an update loop.
        if (Math.abs(internal - v) >= sliderStep) internal = v;
    });

    // Capture handlers mark the thumb active before bits-ui calls onValueChange.
    function onValueChange(v: number) {
        if (!sliderActive) return;
        value = v;
    }

    // Rewriting the field during typing would replace a first digit below min and block multi-digit entry.
    let inputEl = $state<HTMLInputElement | null>(null);
    let editing = $state(false);

    function displayValue(v: number | undefined): string {
        if (v == null) return '';
        return fixed === undefined ? String(v) : v.toFixed(fixed);
    }

    $effect(() => {
        const display = displayValue(value);
        if (inputEl && !editing && inputEl.value !== display) {
            inputEl.value = display;
        }
    });

    function onInput(e: Event) {
        const el = e.currentTarget as HTMLInputElement;
        editing = true;
        if (el.value === '') return;
        const n = el.valueAsNumber;
        if (Number.isNaN(n)) return; // Preserve partial input such as "1." or "-".
        value = n;
    }

    function normalizeField(el: HTMLInputElement) {
        el.value = displayValue(value);
    }
</script>

<svelte:window
    onpointerup={() => (sliderActive = false)}
    onkeyup={() => (sliderActive = false)}
/>

<div class={cn('flex items-center gap-2 w-full', className)}>
    <SliderPrimitive.Root
        type="single"
        bind:value={internal}
        {min}
        {max}
        step={sliderStep}
        {disabled}
        {onValueChange}
        onpointerdowncapture={() => (sliderActive = true)}
        onkeydowncapture={() => (sliderActive = true)}
        data-slot="slider"
        data-unset={value === undefined ? '' : undefined}
        class={
            'relative flex w-full touch-none items-center select-none h-5 ' +
            'data-disabled:opacity-50 data-disabled:pointer-events-none ' +
            'data-[unset]:opacity-40'
        }
    >
        {#snippet children({ thumbItems })}
            <span
                data-slot="slider-track"
                class="bg-button relative h-2 grow overflow-hidden rounded-full"
            >
                <SliderPrimitive.Range
                    data-slot="slider-range"
                    class="bg-primary absolute h-full"
                />
            </span>
            {#each thumbItems as thumb (thumb)}
                <SliderPrimitive.Thumb
                    data-slot="slider-thumb"
                    index={thumb.index}
                    class={
                        'block size-4 shrink-0 rounded-full border-2 border-primary bg-themewhite shadow-sm ' +
                        'transition-[box-shadow,transform] cursor-grab active:cursor-grabbing hover:scale-110 ' +
                        'disabled:pointer-events-none disabled:opacity-50'
                    }
                />
            {/each}
        {/snippet}
    </SliderPrimitive.Root>
    {#if format}
        <span class={cn('shrink-0 text-sm text-subtext text-right tabular-nums', inputWidth)}>
            {format(value ?? min)}
        </span>
    {:else if showInput}
        <input
            bind:this={inputEl}
            type="number"
            oninput={onInput}
            onfocus={() => (editing = true)}
            onblur={(e) => { editing = false; normalizeField(e.currentTarget); }}
            onchange={(e) => normalizeField(e.currentTarget)}
            {step}
            {disabled}
            placeholder={inputPlaceholder}
            class={cn(
                'risu-field-border shrink-0 numinput rounded-md bg-transparent ' +
                'h-8 px-2 py-1 text-sm text-maintext text-right ' +
                'placeholder:text-xs ' +
                'disabled:opacity-50 disabled:cursor-not-allowed',
                inputWidth
            )}
        />
    {/if}
</div>

<style>
    .numinput::-webkit-outer-spin-button,
    .numinput::-webkit-inner-spin-button {
        -webkit-appearance: none;
        margin: 0;
    }
    .numinput {
        -moz-appearance: textfield;
        appearance: textfield;
    }
</style>
