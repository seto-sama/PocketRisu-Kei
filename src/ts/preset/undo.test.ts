import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  modelPresetTags: [{ id: 'tag', name: 'Tag' }],
  modelPresets: [{ id: 'preset', name: 'Preset', tagIds: ['tag'] }],
}))
vi.mock('../stores.svelte', () => ({ DBState: { db } }))
vi.mock('../globalApi.svelte', () => ({ requestImmediateSave: vi.fn() }))
vi.mock('../alert.svelte', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))

import { withPresetUndo } from './undo'
import { clearUndoHistory, undoLastAction } from '../undo'

beforeEach(clearUndoHistory)

describe('preset deletion undo', () => {
  it('restores a tag and its memberships together while preserving unrelated edits', async () => {
    withPresetUndo(['modelPresetTags', 'modelPresets'], () => {
      db.modelPresetTags = []
      db.modelPresets[0].tagIds = undefined
    })
    db.modelPresets[0].name = 'Renamed'
    expect(await undoLastAction()).toBe(true)
    expect(db.modelPresetTags).toEqual([{ id: 'tag', name: 'Tag' }])
    expect(db.modelPresets[0]).toEqual({ id: 'preset', name: 'Renamed', tagIds: ['tag'] })
  })
})
