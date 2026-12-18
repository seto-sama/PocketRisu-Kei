// @vitest-environment happy-dom
import { describe, test, expect } from 'vitest'
import { flushSync } from 'svelte'
import { deepTouch } from './deepTouch.svelte'

// toJSON() reads reactive state through a closure; module scope avoids Svelte's nested-class warning.

// deepTouch must never fire fewer times than $state.snapshot, or a save never triggers.

function run(mutations: Array<(s: any) => void>) {
  const state = $state({
    scalar: 1,
    nested: { a: { b: 1 }, c: 'x' },
    list: [{ v: 1 }, { v: 2 }],
    dict: { k1: 1 } as Record<string, any>,
  })
  let touchRuns = 0
  let snapRuns = 0
  const stop = $effect.root(() => {
    $effect(() => {
      deepTouch(state)
      touchRuns++
    })
    $effect(() => {
      $state.snapshot(state)
      snapRuns++
    })
  })
  flushSync()
  expect(touchRuns).toBe(1)
  expect(snapRuns).toBe(1)
  const steps: Array<{ touch: number; snap: number }> = []
  for (const m of mutations) {
    m(state)
    flushSync()
    steps.push({ touch: touchRuns, snap: snapRuns })
  }
  stop()
  return steps
}

describe('deepTouch subscribes identically to $state.snapshot', () => {
  test('deep value change fires both', () => {
    const s = run([
      x => {
        x.nested.a.b = 99
      },
    ])
    expect(s[0].touch).toBe(s[0].snap)
    expect(s[0].touch).toBe(2)
  })

  test('object key ADD fires both (the subtle ownKeys case)', () => {
    const s = run([
      x => {
        x.dict.k2 = 5
      },
    ])
    expect(s[0].touch).toBe(s[0].snap)
    expect(s[0].touch).toBeGreaterThan(1)
  })

  test('object key DELETE fires both', () => {
    const s = run([
      x => {
        delete x.dict.k1
      },
    ])
    expect(s[0].touch).toBe(s[0].snap)
    expect(s[0].touch).toBeGreaterThan(1)
  })

  test('a sequence of mixed mutations keeps run-counts in lockstep', () => {
    const steps = run([
      x => {
        x.nested.c = 'y'
      },
      x => {
        x.list.push({ v: 9 })
      },
      x => {
        x.dict.added = true
      },
      x => {
        x.nested.a.b = 7
      },
      x => {
        delete x.dict.k1
      },
      x => {
        x.list[1].v = 100
      },
    ])
    for (const st of steps) expect(st.touch).toBe(st.snap)
  })
})
