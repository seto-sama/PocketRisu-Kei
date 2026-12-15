import { expect, it } from 'vitest'
import { queueDisplayLua } from './luaDisplayQueue'

function busy(ms: number) {
    const end = performance.now() + ms
    while (performance.now() < end) {
        /* simulate a Lua run */
    }
}

it('runs display Lua in call order and lets other tasks in between slices', async () => {
    const events: string[] = []
    setTimeout(() => events.push('timer'), 0)
    const runs = [1, 2, 3, 4].map(id =>
        queueDisplayLua(async () => {
            events.push(`start ${id}`)
            await Promise.resolve()
            busy(5)
            events.push(`end ${id}`)
            if (id === 2) throw new Error('synthetic failure')
            return id
        }),
    )
    const results = await Promise.allSettled(runs)

    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled'])
    const runEvents = events.filter(event => event !== 'timer')
    expect(runEvents).toEqual(['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3', 'start 4', 'end 4'])
    expect(events.slice(0, events.indexOf('start 4'))).toContain('timer')
})
