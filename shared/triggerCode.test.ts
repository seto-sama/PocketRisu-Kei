import { expect, it } from 'vitest'
import { triggerCodeLogEntries } from './triggerCode.mjs'

it('splits long removed trigger code into numbered log entries that rejoin to the original', () => {
    const code = '한'.repeat(5000)
    const entries = triggerCodeLogEntries({ owner: 'character "A"', code })
    expect(entries.map(entry => entry.message)).toEqual([
        'Removed retired V1 code trigger from character "A" (1/2)',
        'Removed retired V1 code trigger from character "A" (2/2)',
    ])
    expect(entries.map(entry => entry.description).join('')).toBe(code)
})
