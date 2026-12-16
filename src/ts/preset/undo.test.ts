import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ db: {} as any }))
vi.mock('../stores.svelte', () => ({
    DBState: {
        get db() {
            return mocks.db
        },
    },
}))
vi.mock('../globalApi.svelte', () => ({ requestImmediateSave: vi.fn() }))
vi.mock('../alert.svelte', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))

import { withPresetUndo } from './undo'
import { clearUndoHistory, undoLastAction } from '../undo'

beforeEach(clearUndoHistory)

describe('preset deletion undo', () => {
    it('restores a tag and its memberships together while preserving unrelated edits', async () => {
        mocks.db = {
            modelPresetTags: [{ id: 'tag', name: 'Tag' }],
            modelPresets: [{ id: 'preset', name: 'Preset', tagIds: ['tag'] }],
        }
        withPresetUndo(['modelPresetTags', 'modelPresets'], () => {
            mocks.db.modelPresetTags = []
            mocks.db.modelPresets[0].tagIds = undefined
        })
        mocks.db.modelPresets[0].name = 'Renamed'
        expect(await undoLastAction()).toBe(true)
        expect(mocks.db.modelPresetTags).toEqual([{ id: 'tag', name: 'Tag' }])
        expect(mocks.db.modelPresets[0]).toEqual({ id: 'preset', name: 'Renamed', tagIds: ['tag'] })
    })
})
