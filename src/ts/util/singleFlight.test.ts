import { setImmediate } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { createSingleFlightRunner } from './singleFlight'

it('blocks only the pending key and accepts it again after completion', async () => {
    const run = createSingleFlightRunner('test')
    const events: string[] = []
    let finish!: () => void
    const pending = new Promise<void>(resolve => {
        finish = resolve
    })

    run('delete', async () => {
        events.push('started')
        await pending
        events.push('finished')
    })
    run('delete', () => {
        events.push('duplicate')
    })
    await setImmediate()
    expect(events).toEqual(['started'])

    run('delete', () => {
        events.push('duplicate while running')
    })
    run('download', () => {
        events.push('downloaded')
    })
    await setImmediate()
    expect(events).toEqual(['started', 'downloaded'])

    finish()
    await setImmediate()
    run('delete', () => {
        events.push('next delete')
    })
    await setImmediate()
    expect(events).toEqual(['started', 'downloaded', 'finished', 'next delete'])
})
