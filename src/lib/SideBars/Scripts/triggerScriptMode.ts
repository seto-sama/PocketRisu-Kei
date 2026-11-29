import type { triggerscript } from "src/ts/storage/database.svelte";

export type TriggerScriptMode = 'v1' | 'v1code' | 'v2' | 'lua';

export function createDefaultV2Triggers(): triggerscript[] {
    return [{
        comment: '',
        type: 'manual',
        conditions: [],
        effect: [{ type: 'v2Header', code: '', indent: 0 }],
    }, {
        comment: 'New Event',
        type: 'manual',
        conditions: [],
        effect: [],
    }];
}

export function getTriggerScriptMode(value: triggerscript[] | null | undefined): TriggerScriptMode {
    const firstEffectType = value?.[0]?.effect?.[0]?.type;
    if (firstEffectType === 'v2Header') return 'v2';
    if (firstEffectType === 'triggerlua') return 'lua';
    if (firstEffectType === 'triggercode') return 'v1code';
    return 'v1';
}

export function getDisplayedTriggerScriptMode(
    value: triggerscript[] | null | undefined,
): Exclude<TriggerScriptMode, 'v1'> {
    const mode = getTriggerScriptMode(value)
    return mode === 'v1' ? 'v2' : mode
}
