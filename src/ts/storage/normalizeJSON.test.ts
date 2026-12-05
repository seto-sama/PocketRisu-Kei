import { describe, expect, test, vi } from 'vitest';
import { normalizeJSON } from './risuSave';

// Avoid Svelte imports and module side effects from risuSave.ts.
vi.mock('./database.svelte', () => ({}));
vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }));

describe('normalizeJSON path-based cycle detection', () => {
    test('shared (non-circular) object appearing twice survives in both places', () => {
        const shared = { key: 'apiKey', type: 'string' };
        const result = normalizeJSON({ a: [shared], b: [shared] });
        expect(result).toEqual({
            a: [{ key: 'apiKey', type: 'string' }],
            b: [{ key: 'apiKey', type: 'string' }],
        });
        expect(result.b[0]).not.toBeNull();
    });

    test('real circular reference is replaced with null without infinite loop', () => {
        const o: any = {};
        o.self = o;
        const result = normalizeJSON(o);
        expect(result).toEqual({ self: null });
    });

});
