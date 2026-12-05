<script lang="ts">
    import type { SettingItem, SettingContext } from 'src/ts/setting/types';
    import { getLabel, getSettingValue, setSettingValue } from 'src/ts/setting/utils';
    import { untrack } from 'svelte';
    import { language } from 'src/lang';
    import Slider from '../../UI/components/Slider.svelte';
    import Switch from '../../UI/components/Switch.svelte';
    import Help from 'src/lib/Others/Help.svelte';
    import SettingItemRow from './SettingItemRow.svelte';

    interface Props {
        item: SettingItem;
        ctx: SettingContext;
    }

    let { item, ctx }: Props = $props();

    let localValue: any = $derived(getSettingValue(item, ctx));
    let disabled = $derived(typeof item.options?.disabled === 'function' ? item.options.disabled(ctx) : !!item.options?.disabled);

    function commitValue(val: any) {
        localValue = val;
        untrack(() => {
            if (val !== getSettingValue(item, ctx)) {
                setSettingValue(item, val, ctx);
            }
        });
    }

    // Precision sliders keep numeric input; customText sliders use labels instead.
    let rowFormat = $derived.by(() => {
        const ct = item.options?.customText;
        if (ct === undefined) return undefined;
        return typeof ct === 'function' ? ct : () => ct as string;
    });

    // Convert raw stored units at the binding boundary (e.g. temperature 0–200 ↔ 0–2).
    // -1000 marks a disabled slider; enabling restores defaultValue or min.
    let blockHelpText = $derived(
        item.helpKey ? (language.help as any)[item.helpKey] : undefined
    );

    function roundReal(v: number): number {
        return Math.round(v * 1e6) / 1e6;
    }

    let sliderMult = $derived(item.options?.multiple ?? 1);
    let sliderMin = $derived(roundReal((item.options?.min ?? 0) * sliderMult));
    let sliderMax = $derived(roundReal((item.options?.max ?? 100) * sliderMult));
    let sliderStep = $derived(roundReal((item.options?.step ?? 1) * sliderMult));
    let rowSliderMin = $derived(
        item.options?.disableable ? roundReal(sliderMin - sliderStep) : sliderMin
    );
    let sliderEnabled = $derived(typeof localValue === 'number' && localValue !== -1000);

    function readSliderValue(): number {
        if (!sliderEnabled) return sliderMin;
        return roundReal(localValue * sliderMult);
    }

    function writeSliderValue(v: number) {
        commitValue(roundReal(v / sliderMult));
    }

    function writeRowSliderValue(v: number) {
        if (item.options?.disableable && v < sliderMin) {
            commitValue(-1000);
            return;
        }
        writeSliderValue(v);
    }

    function setSliderEnabled(on: boolean) {
        const defaultValue = item.options?.defaultValue;
        const enabledValue = typeof defaultValue === 'number' && Number.isFinite(defaultValue)
            ? defaultValue
            : (item.options?.min ?? 0);
        commitValue(on ? enabledValue : -1000);
    }
</script>

{#if ctx.layout === 'row'}
    <SettingItemRow {item} compact={ctx.compact}>
        {#snippet control()}
            {#if !item.options?.disableable || sliderEnabled}
                <div class="w-(--risu-control-width)">
                    <Slider
                        min={rowSliderMin}
                        max={sliderMax}
                        step={sliderStep}
                        fixed={item.options?.fixed}
                        {disabled}
                        format={rowFormat}
                        inputWidth="w-16"
                        bind:value={readSliderValue, writeRowSliderValue}
                    />
                </div>
            {:else}
                <Switch checked={false} onCheckedChange={setSliderEnabled} />
            {/if}
        {/snippet}
    </SettingItemRow>
{:else if ctx.layout === 'block'}
    <!-- The block divider must wrap both the label and full-width slider. -->
    <div class="py-3 border-t border-darkborderc">
        <div class="flex items-center justify-between gap-3">
            <div class="flex flex-col min-w-0">
                <span class="text-sm text-maintext {item.classes ?? ''}">{getLabel(item)}</span>
                {#if blockHelpText}<p class="text-xs text-subtext mt-0.5">{blockHelpText}</p>{/if}
            </div>
            {#if item.options?.disableable}
                <div class="flex shrink-0 items-center">
                    <Switch checked={sliderEnabled} onCheckedChange={setSliderEnabled} />
                </div>
            {/if}
        </div>
        {#if !item.options?.disableable || sliderEnabled}
            <Slider
                className="mt-2"
                min={sliderMin}
                max={sliderMax}
                step={sliderStep}
                {disabled}
                bind:value={readSliderValue, writeSliderValue}
            />
        {/if}
    </div>
{:else}
    <span class="text-maintext {item.classes ?? ''}" data-setting-id={item.id}>
        {getLabel(item)}
        {#if item.helpKey}<Help key={item.helpKey as any}/>{/if}
    </span>
    {#if !item.options?.disableable || sliderEnabled}
    <Slider
        className="mt-2 mb-4"
        min={sliderMin}
        max={sliderMax}
        step={sliderStep}
        fixed={item.options?.fixed}
        {disabled}
        format={rowFormat}
        bind:value={readSliderValue, writeSliderValue}
    />
    {:else}
        <div class="mt-2 mb-4"><Switch checked={false} onCheckedChange={setSliderEnabled} /></div>
    {/if}
{/if}
