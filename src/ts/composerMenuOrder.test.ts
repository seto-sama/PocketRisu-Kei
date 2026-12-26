import { expect, it } from 'vitest'
import { completeMenuOrder } from './composerMenuOrder'
import { mergeVisibleSidebarMenuOrder } from './sidebarMenuOrder'

it('places new items after their default predecessor and keeps the place of unavailable ones', () => {
  expect(completeMenuOrder([], ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
  const order = completeMenuOrder(['c', 'unloaded', 'a'], ['a', 'b', 'c'])
  expect(order).toEqual(['c', 'unloaded', 'a', 'b'])
  expect(mergeVisibleSidebarMenuOrder(order, ['b', 'c', 'a'])).toEqual(['b', 'unloaded', 'c', 'a'])
})
