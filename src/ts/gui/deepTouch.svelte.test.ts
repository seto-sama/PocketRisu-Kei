// @vitest-environment happy-dom
import { describe, test, expect } from 'vitest'
import { flushSync } from 'svelte'
import { deepTouch } from './deepTouch.svelte'

// toJSON() reads reactive state through a closure; module scope avoids Svelte's nested-class warning.
class Mirror {
    read: () => unknown
    constructor(read: () => unknown) {
        this.read = read
    }
    toJSON() {
        return { mirrored: this.read() }
    }
}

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

    test('array push (length grow) fires both', () => {
        const s = run([
            x => {
                x.list.push({ v: 3 })
            },
        ])
        expect(s[0].touch).toBe(s[0].snap)
        expect(s[0].touch).toBeGreaterThan(1)
    })

    test('array element field change fires both', () => {
        const s = run([
            x => {
                x.list[0].v = 42
            },
        ])
        expect(s[0].touch).toBe(s[0].snap)
    })

    test('array splice (shrink) fires both', () => {
        const s = run([
            x => {
                x.list.splice(0, 1)
            },
        ])
        expect(s[0].touch).toBe(s[0].snap)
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

    test('scalar change fires both', () => {
        const s = run([
            x => {
                x.scalar = 2
            },
        ])
        expect(s[0].touch).toBe(s[0].snap)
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

    test('no spurious extra runs: unrelated no-op re-assign of same value', () => {
        const steps = run([
            x => {
                x.scalar = x.scalar
            }, // same value — neither should fire
        ])
        expect(steps[0].touch).toBe(steps[0].snap)
    })
})

describe('deepTouch — non-plain / inherited edge cases (P2 regressions)', () => {
    // toJSON() reads state an own-enumerable walk can't reach; non-plain values defer to $state.snapshot.
    test('non-plain toJSON() reading reactive state fires deepTouch and snapshot equally', () => {
        const side = $state({ v: 1 })
        const state = $state({ box: new Mirror(() => side.v) })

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
        const before = { t: touchRuns, s: snapRuns }

        side.v = 2 // change a value only toJSON() reaches
        flushSync()

        expect(touchRuns - before.t).toBe(snapRuns - before.s)
        stop()
    })

    // for..in would read an inherited throwing getter; Object.keys, like snapshot, never does.
    test('inherited throwing getter does not make deepTouch throw', () => {
        const proto: any = {}
        Object.defineProperty(proto, 'boom', {
            get() {
                throw new Error('inherited getter should not be read')
            },
            enumerable: true,
        })
        const obj = Object.create(proto)
        obj.safe = { v: 1 }
        const state = $state({ storage: obj as any })

        let threw = false
        const stop = $effect.root(() => {
            $effect(() => {
                try {
                    deepTouch(state)
                } catch {
                    threw = true
                }
            })
        })
        flushSync()
        stop()
        expect(threw).toBe(false)
    })
})
