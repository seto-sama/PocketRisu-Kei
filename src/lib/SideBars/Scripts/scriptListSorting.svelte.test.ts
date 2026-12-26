// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync } from 'svelte'
import type { Options, SortableEvent } from 'sortablejs'
import { cleanupMounted, createTarget, mountTest } from 'src/lib/__testMount'
import RegexList from './RegexList.svelte'
import TriggerV2List from './TriggerV2List.svelte'

const lists = vi.hoisted(() => [] as { element: HTMLElement; options: Options }[])
vi.mock('sortablejs', () => ({
  default: {
    create: (element: HTMLElement, options: Options) => {
      lists.push({ element, options })
      return {
        option: (key: string, value: unknown) => Object.assign(options, { [key]: value }),
        destroy: () => {},
      }
    },
  },
}))
beforeEach(() => {
  lists.length = 0
})
afterEach(cleanupMounted)

function dragFirstItemTo(newDraggableIndex: number) {
  const { element, options } = lists[0]
  const item = element.children[0] as HTMLElement
  const event = {
    item,
    from: element,
    to: element,
    oldDraggableIndex: 0,
    newDraggableIndex,
  } as unknown as SortableEvent
  options.onStart!(event)
  element.insertBefore(item, element.children[newDraggableIndex].nextSibling)
  options.onEnd!(event)
  flushSync()
}

test('moves regex scripts and stops sorting while a search hides some of them', () => {
  const props = $state({
    value: ['A', 'B', 'C'].map(comment => ({ comment, in: comment, out: '', type: 'editinput' })),
    search: '',
  })
  const target = createTarget()
  mountTest(RegexList, { target, props })
  flushSync()
  dragFirstItemTo(2)
  expect(props.value.map(script => script.comment)).toEqual(['B', 'C', 'A'])
  expect(lists[0].options.disabled).toBe(false)
  props.search = 'B'
  flushSync()
  expect(lists[0].options.disabled).toBe(true)
})

test('moves triggers behind the header trigger and stops sorting while one is open', () => {
  const trigger = (comment: string) => ({ comment, type: 'manual' as const, conditions: [], effect: [] })
  const props = $state({ value: ['header', 'A', 'B', 'C'].map(trigger) })
  const target = createTarget()
  mountTest(TriggerV2List, { target, props })
  flushSync()
  dragFirstItemTo(1)
  expect(props.value.map(trigger => trigger.comment)).toEqual(['header', 'B', 'A', 'C'])
  target.querySelector<HTMLElement>('[data-disclosure-toggle]')!.click()
  flushSync()
  expect(lists[0].options.disabled).toBe(true)
})
