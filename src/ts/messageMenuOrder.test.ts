import { expect, it } from 'vitest'
import { normalizeMessageMenuOrder, placeMessageActions } from './messageMenuOrder'

it('drops unknown keys and restores missing ones around the saved places', () => {
  const order = normalizeMessageMenuOrder(['branch', 'unknown', 'divider:narrow', 'branch'])
  expect(order.indexOf('branch')).toBeLessThan(order.indexOf('divider:narrow'))
  expect(order.toSorted()).toEqual(normalizeMessageMenuOrder(undefined).toSorted())
})

it('splits the shown actions between the toolbar and the menu', () => {
  // Dividers work by position, so dragging one past the other changes nothing.
  const place = (narrow: boolean, hasMenu = true) =>
    placeMessageActions(['edit', 'divider:menu', 'copy', 'tts', 'divider:narrow', 'branch'], ['tts'], {
      narrow,
      hasMenu,
      editing: false,
    })
  expect(place(false)).toEqual({ toolbar: ['edit', 'copy'], menu: ['branch'] })
  expect(place(true)).toEqual({ toolbar: ['edit'], menu: ['copy', 'branch'] })
  // The first message has no menu to hold them.
  expect(place(true, false).toolbar).toContain('copy')
})
