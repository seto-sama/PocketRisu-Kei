import type { triggerscript } from 'src/ts/storage/database.svelte'

export function createV2HeaderTrigger(): triggerscript {
    return {
        comment: '',
        type: 'manual',
        conditions: [],
        effect: [{ type: 'v2Header', code: '', indent: 0 }],
    }
}

export function createDefaultV2Triggers(): triggerscript[] {
    return [
        createV2HeaderTrigger(),
        {
            comment: 'New Event',
            type: 'manual',
            conditions: [],
            effect: [],
        },
    ]
}

export function isLuaTriggerScript(value: triggerscript[] | null | undefined): boolean {
    return value?.[0]?.effect?.[0]?.type === 'triggerlua'
}
