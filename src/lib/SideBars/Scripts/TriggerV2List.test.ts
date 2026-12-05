// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import TriggerV2List from './TriggerV2List.svelte';
import type { triggerscript } from 'src/ts/process/triggers';
import { language } from 'src/lang';
import { alertConfirm } from 'src/ts/alert.svelte';
import { DBState } from 'src/ts/stores.svelte';

vi.mock('src/ts/alert.svelte', async (importOriginal) => ({
    ...await importOriginal<typeof import('src/ts/alert.svelte')>(),
    alertConfirm: vi.fn(async () => true),
}));

const mounted: ReturnType<typeof mount>[] = [];

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)));
    document.body.innerHTML = '';
});

describe('Trigger V2 effect picker', () => {
    test('allows deleting the last trigger and adding one again', async () => {
        const target = document.createElement('div');
        document.body.appendChild(target);
        const value: triggerscript[] = [
            {
                comment: '',
                type: 'manual',
                conditions: [],
                effect: [{ type: 'v2Header', code: '', indent: 0 }],
            },
            { comment: 'Last event', type: 'manual', conditions: [], effect: [] },
        ];
        // An unstored list falls back to confirming instead of offering undo.
        DBState.db = { modules: [], characters: [] } as never;
        mounted.push(mount(TriggerV2List, { target, props: { value } }));
        await tick();

        const removeButton = target.querySelector<HTMLButtonElement>('[data-disclosure-action="delete"]');
        expect(removeButton).toBeTruthy();
        expect(removeButton!.disabled).toBe(false);

        vi.mocked(alertConfirm).mockResolvedValueOnce(false);
        removeButton!.click();
        await tick();
        expect(target.querySelector('[data-trigger-v2-index="1"]')).toBeTruthy();

        removeButton!.click();
        await expect.poll(() => target.querySelector('[data-trigger-v2-index]')).toBeNull();
        expect(target.textContent).toContain(language.noTriggerScripts);

        const addButton = target.querySelector<HTMLButtonElement>(`button[aria-label="${language.add}"]`);
        expect(addButton).toBeTruthy();
        addButton!.click();
        await tick();
        expect(target.querySelector('[data-trigger-v2-index="1"]')).toBeTruthy();
        expect(target.textContent).not.toContain(language.noTriggerScripts);
    });

    test('renders every Lorebook V2 action in the action select', async () => {
        const target = document.createElement('div');
        document.body.appendChild(target);
        const value: triggerscript[] = [
            {
                comment: '',
                type: 'manual',
                conditions: [],
                effect: [{ type: 'v2Header', code: '', indent: 0 }],
            },
            {
                comment: 'Test event',
                type: 'manual',
                conditions: [],
                effect: [],
            },
        ];

        mounted.push(mount(TriggerV2List, { target, props: { value } }));
        await tick();

        const trigger = target.querySelector<HTMLElement>('[data-trigger-v2-index="1"]');
        trigger?.querySelector<HTMLElement>('[data-disclosure-toggle]')?.click();
        await tick();
        trigger?.querySelector<HTMLButtonElement>(`button[aria-label="${language.add}"]`)?.click();
        await tick();

        const categorySelect = Array.from(trigger?.querySelectorAll<HTMLSelectElement>('select') ?? [])
            .find(select => Array.from(select.options).some(option => option.textContent?.trim() === 'Lorebook V2'));
        const categoryPicker = categorySelect?.parentElement?.querySelector<HTMLElement>('[data-slot="select-trigger"]');
        expect(categoryPicker).toBeTruthy();
        categoryPicker!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await tick();
        const lorebookOption = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
            .find(option => option.textContent?.trim() === 'Lorebook V2');
        expect(lorebookOption).toBeTruthy();
        lorebookOption!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        await tick();

        const actionSelect = Array.from(trigger?.querySelectorAll<HTMLSelectElement>('select') ?? [])
            .find(select => Array.from(select.options).some(option => option.value === 'v2GetAllLorebooks'));
        expect(Array.from(actionSelect?.options ?? []).map(option => option.value)).toEqual([
            '',
            'v2GetAllLorebooks',
            'v2GetLorebookByName',
            'v2GetLorebookByIndex',
            'v2CreateLorebook',
            'v2ModifyLorebookByIndex',
            'v2DeleteLorebookByIndex',
            'v2GetLorebookCountNew',
            'v2SetLorebookAlwaysActive',
        ]);
    });

    test('shows imported effect values in summaries as text, not HTML', async () => {
        const target = document.createElement('div');
        document.body.appendChild(target);
        const payload = '<img src=x data-injected>';
        const value = [
            {
                comment: '',
                type: 'manual',
                conditions: [],
                effect: [{ type: 'v2Header', code: '', indent: 0 }],
            },
            {
                comment: 'Imported',
                type: 'manual',
                conditions: [],
                effect: [
                    { type: 'v2SetVar', operator: '=', var: payload, value: payload, valueType: 'value', indent: '0;" data-injected="' },
                    { type: 'v2Comment', value: payload, indent: 0 },
                    { type: 'v2EndIndent', indent: '1"><img data-injected src=x>' },
                ],
            },
        ] as unknown as triggerscript[];
        mounted.push(mount(TriggerV2List, { target, props: { value } }));
        await tick();
        target.querySelector<HTMLElement>('[data-trigger-v2-index="1"] [data-disclosure-toggle]')!.click();
        await expect.poll(() => target.textContent).toContain(payload);

        expect(target.querySelector('[data-injected]')).toBeNull();
        expect(target.querySelector('img')).toBeNull();
    });
});
