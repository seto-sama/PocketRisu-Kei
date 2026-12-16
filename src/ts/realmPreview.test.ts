import { afterEach, expect, it, vi } from 'vitest'
import type { hubType } from './characterCards'

vi.mock('./characterCards', () => ({ getRisuHub: vi.fn() }))

import { getRisuHub } from './characterCards'
import { getRealmPreview } from './realmPreview'

afterEach(() => vi.useRealTimers())

it('shares pending requests, expires results after completion, and retries empty responses', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const cards = [{ id: 'synthetic-character' }] as hubType[]
    let resolve!: (cards: hubType[]) => void
    vi.mocked(getRisuHub).mockImplementationOnce(
        () =>
            new Promise(done => {
                resolve = done
            }),
    )

    const first = getRealmPreview()
    const second = getRealmPreview()
    expect(getRisuHub).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(10_000)
    resolve(cards)
    expect(await Promise.all([first, second])).toEqual([cards, cards])
    vi.advanceTimersByTime(59_999)
    expect(await getRealmPreview()).toEqual(cards)
    expect(getRisuHub).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    vi.mocked(getRisuHub).mockResolvedValueOnce([])
    expect(await getRealmPreview()).toEqual([])
    expect(getRisuHub).toHaveBeenCalledTimes(2)

    vi.mocked(getRisuHub).mockResolvedValueOnce(cards)
    expect(await getRealmPreview()).toEqual(cards)
    expect(getRisuHub).toHaveBeenCalledTimes(3)
})
