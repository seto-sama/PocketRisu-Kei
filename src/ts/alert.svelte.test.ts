import { expect, it, vi } from 'vitest'
import { alertSelect, setAlert, waitAlert } from './alert.svelte'

vi.mock('./storage/database.svelte', () => ({ pocketKeiVer: 'test' }))
vi.mock('./stores.svelte', () => ({ overlayState: { togglePresetsOpen: false } }))
vi.mock('./log', () => ({ addLog: vi.fn() }))
vi.mock('./log-capture', () => ({ nativeConsoleError: vi.fn() }))

it('returns the dismissing answer even when a follow-up alert replaces it in the same tick', async () => {
    const selection = alertSelect(['a', 'b'])
    setAlert({ type: 'none', msg: '1' })
    setAlert({ type: 'wait', msg: 'Working...' })

    await expect(selection).resolves.toBe('1')
    setAlert({ type: 'none', msg: '' })
    await expect(waitAlert()).resolves.toBe('')
})
