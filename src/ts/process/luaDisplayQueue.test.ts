import { expect, it, vi } from 'vitest'
import { queueDisplayLua } from './luaDisplayQueue'

it('yields between slow jobs and continues in order after a failure', async () => {
    const events: string[] = []
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    vi.stubGlobal('scheduler', { yield: async () => events.push('yield') })
    try {
        const first = queueDisplayLua(async () => {
            await Promise.resolve()
            events.push('first')
            clock.mockReturnValue(100)
            throw new Error('synthetic failure')
        })
        const second = queueDisplayLua(async () => events.push('second'))
        await expect(first).rejects.toThrow('synthetic failure')
        await second
        expect(events).toEqual(['first', 'yield', 'second'])
    } finally {
        clock.mockRestore()
        vi.unstubAllGlobals()
    }
})
