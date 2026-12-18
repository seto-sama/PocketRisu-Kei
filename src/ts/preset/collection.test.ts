import { describe, expect, it } from 'vitest'
import { clonePresetWithNewId, movePresetItem, reorderPresetSubset } from './collection'

const item = (id: string) => ({ id, name: id })

describe('preset collection', () => {
  it('gives copies of reactive presets a new ID and independent settings', () => {
    const source = new Proxy({ id: 'source', name: 'Source', settings: { value: 1 } }, {})
    const copy = clonePresetWithNewId(source)
    expect(copy.id).not.toBe(source.id)
    expect(copy.settings).toEqual(source.settings)
    copy.settings.value = 2
    expect(source.settings.value).toBe(1)
  })

  it('keeps the selected stable id while moving', () => {
    const items = [item('first'), item('selected'), item('third')]
    const moved = movePresetItem(items, 1, 1, 3)
    expect(moved.items.map(entry => entry.id)).toEqual(['first', 'third', 'selected'])
    expect(moved.items[moved.selectedIndex].id).toBe('selected')
  })

  it('reorders an ID-backed subset without moving unrelated items', () => {
    const items = [item('first'), item('fixed'), item('second'), item('third')]
    const result = reorderPresetSubset(items, 2, ['third', 'second', 'first'])
    expect(result.items.map(entry => entry.id)).toEqual(['third', 'fixed', 'second', 'first'])
    expect(result.items[result.selectedIndex].id).toBe('second')
  })
})
