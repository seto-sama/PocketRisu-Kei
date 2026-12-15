import { describe, expect, it } from 'vitest'
import {
    appendPresetItem,
    clonePresetWithNewId,
    duplicatePresetItem,
    movePresetItem,
    reorderPresetSubset,
    removePresetItem,
} from './collection'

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

    it('selects appended and duplicated items', () => {
        const first = item('first')
        const appended = appendPresetItem([first], item('second'))
        const duplicated = duplicatePresetItem(appended.items, 0, source => ({
            ...source,
            id: 'copy',
            name: `${source.name} Copy`,
        }))

        expect(appended.items[appended.selectedIndex].id).toBe('second')
        expect(duplicated.items.map(entry => entry.id)).toEqual(['first', 'second', 'copy'])
        expect(duplicated.items[duplicated.selectedIndex].id).toBe('copy')
    })

    it('keeps the selected stable id while moving', () => {
        const items = [item('first'), item('selected'), item('third')]
        const moved = movePresetItem(items, 1, 1, 3)

        expect(moved.items.map(entry => entry.id)).toEqual(['first', 'third', 'selected'])
        expect(moved.items[moved.selectedIndex].id).toBe('selected')
    })

    it('selects the last remaining item even when deleting an unselected item', () => {
        const result = removePresetItem([item('first'), item('second'), item('third')], 1, 0)

        expect(result.items.map(entry => entry.id)).toEqual(['second', 'third'])
        expect(result.items[result.selectedIndex].id).toBe('third')
    })

    it('keeps the final preset unless an empty collection is allowed', () => {
        const items = [item('only')]

        expect(removePresetItem(items, 0, 'only').items).toEqual(items)
        expect(removePresetItem(items, 0, 'only', 0).items).toEqual([])
    })

    it('reorders an ID-backed subset without moving unrelated items', () => {
        const items = [item('first'), item('fixed'), item('second'), item('third')]
        const result = reorderPresetSubset(items, 2, ['third', 'second', 'first'])

        expect(result.items.map(entry => entry.id)).toEqual(['third', 'fixed', 'second', 'first'])
        expect(result.items[result.selectedIndex].id).toBe('second')
    })
})
