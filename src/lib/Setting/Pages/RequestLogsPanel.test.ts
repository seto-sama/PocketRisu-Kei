// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import RequestLogsPanel from './RequestLogsPanel.svelte'
import {
    clearFetchLogs,
    clearServerFetchLogs,
    deleteServerFetchLog,
    getServerFetchLogById,
    getServerFetchLogs,
} from 'src/ts/globalApi.svelte'
import type { FetchLog, FetchLogPage } from 'src/ts/requestLogStore'
import { language } from 'src/lang'
import { alertConfirm, alertConfirmMulti, notifyError } from 'src/ts/alert.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({
    getServerFetchLogs: vi.fn(),
    getServerFetchLogById: vi.fn(),
    clearFetchLogs: vi.fn(),
    clearServerFetchLogs: vi.fn(),
    deleteFetchLog: vi.fn(),
    deleteServerFetchLog: vi.fn(),
}))
vi.mock('src/ts/clipboard/keiClipboard.svelte', () => ({ writeSystemClipboard: vi.fn() }))
vi.mock('src/ts/alert.svelte', () => ({
    alertConfirm: vi.fn(),
    alertConfirmMulti: vi.fn(),
    notifyError: vi.fn(),
    notifySuccess: vi.fn(),
}))

const mounted: ReturnType<typeof mount>[] = []
const defaultStorage = {
    currentBytes: 2 * 1024 ** 2,
    maxBytes: 256 * 1024 ** 2,
    minBytes: 1024 ** 2,
}
const page: FetchLogPage = {
    content: [
        {
            id: 'request-1',
            success: true,
            date: '2026-09-06',
            timestamp: 1788652800000,
            url: 'https://example.test/chat',
            model: 'Visible model',
        },
    ],
    total: 2,
    storage: defaultStorage,
}

beforeEach(() => {
    vi.mocked(getServerFetchLogs).mockReset()
    vi.mocked(getServerFetchLogById).mockReset()
    vi.mocked(alertConfirmMulti).mockReset()
    vi.mocked(alertConfirm).mockReset().mockResolvedValue(true)
    vi.mocked(notifyError).mockReset()
    vi.mocked(clearFetchLogs).mockReset()
    vi.mocked(clearServerFetchLogs).mockReset()
    vi.mocked(deleteServerFetchLog).mockReset()
})

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.innerHTML = ''
})

async function renderPanel() {
    const target = document.createElement('div')
    document.body.appendChild(target)
    mounted.push(mount(RequestLogsPanel, { target }))
    await tick()
    return target
}

async function search(target: HTMLElement, query: string) {
    const input = target.querySelector<HTMLInputElement>('input[type="text"]')!
    input.value = query
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await tick()
}

const findRow = (target: HTMLElement, text: string) =>
    Array.from(target.querySelectorAll('button')).find(button => button.textContent?.includes(text))

const hasRow = (target: HTMLElement, text: string) => !!findRow(target, text)

async function clickAction(target: HTMLElement, label: string) {
    const button = Array.from(target.querySelectorAll('button')).find(button => button.textContent?.trim() === label)
    if (!button) throw new Error(`Missing action: ${label}`)
    button.click()
    await tick()
}

describe('request log empty states', () => {
    test('allows deleting retained metadata after the payload has been evicted', async () => {
        vi.mocked(getServerFetchLogs).mockResolvedValue(page)
        vi.mocked(getServerFetchLogById).mockResolvedValue({
            ...page.content[0],
            body: '',
            header: '',
            response: '',
            payloadAvailable: false,
        } satisfies FetchLog)

        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')
        findRow(target, 'Visible model')!.click()

        await expect.poll(() => target.textContent).toContain(language.requestDiagnostics.noRequestLogDesc)
        expect(target.textContent).toContain('https://example.test/chat')

        await clickAction(target, language.delete)
        await expect.poll(() => hasRow(target, 'Visible model')).toBe(false)
        expect(deleteServerFetchLog).toHaveBeenCalledExactlyOnceWith(page.content[0].id)
        expect(clearServerFetchLogs).not.toHaveBeenCalled()
    })

    test('searches on the server and restores the full list when the query is cleared', async () => {
        vi.mocked(getServerFetchLogs).mockImplementation(async ({ search: query } = {}) =>
            query ? { ...page, content: [], total: 0 } : page,
        )
        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')

        await search(target, ' unmatched-query ')
        await expect.poll(() => target.querySelector('[data-slot="empty-state"]')).not.toBeNull()
        expect(getServerFetchLogs).toHaveBeenLastCalledWith({ limit: 100, search: 'unmatched-query' })

        await search(target, '   ')
        await expect.poll(() => target.textContent).toContain('Visible model')
        expect(target.querySelector('[data-slot="empty-state"]')).toBeNull()
    })

    test('does not claim the log is empty while loading or after a load error', async () => {
        let rejectLoad!: (reason: Error) => void
        vi.mocked(getServerFetchLogs).mockReturnValue(
            new Promise((_, reject) => {
                rejectLoad = reject
            }),
        )
        const target = await renderPanel()
        expect(target.querySelector('[data-slot="empty-state"]')).toBeNull()

        rejectLoad(new Error('Test load failure'))
        await expect.poll(() => target.textContent).toContain('Test load failure')
        expect(target.querySelector('[data-slot="empty-state"]')).toBeNull()
    })
})

describe('request log clearing', () => {
    test('deletes payloads only and reloads retained metadata', async () => {
        let finishClear!: () => void
        vi.mocked(clearServerFetchLogs).mockReturnValue(
            new Promise<void>(resolve => {
                finishClear = resolve
            }),
        )
        vi.mocked(getServerFetchLogs).mockResolvedValueOnce(page).mockResolvedValueOnce(page)
        vi.mocked(alertConfirmMulti).mockResolvedValue(0)
        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')

        await clickAction(target, language.deleteAll)

        await expect.poll(() => clearServerFetchLogs).toHaveBeenCalledWith('payload')
        expect(clearFetchLogs).not.toHaveBeenCalled()
        expect(getServerFetchLogs).toHaveBeenCalledOnce()
        finishClear()

        await expect.poll(() => getServerFetchLogs).toHaveBeenCalledTimes(2)
        expect(clearFetchLogs).toHaveBeenCalledWith('payload')
        expect(target.textContent).toContain('Visible model')
    })

    test('deletes metadata too and reloads an empty list', async () => {
        vi.mocked(getServerFetchLogs)
            .mockResolvedValueOnce(page)
            .mockResolvedValueOnce({ content: [], total: 0, storage: defaultStorage })
        vi.mocked(alertConfirmMulti).mockResolvedValue(1)
        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')

        await clickAction(target, language.deleteAll)

        await expect.poll(() => target.textContent).toContain(language.noRequestLogs)
        expect(getServerFetchLogs).toHaveBeenCalledTimes(2)
        expect(clearServerFetchLogs).toHaveBeenCalledWith('all')
        expect(clearFetchLogs).toHaveBeenCalledWith('all')
    })

    test('does not delete anything when the choice dialog is cancelled', async () => {
        vi.mocked(getServerFetchLogs).mockResolvedValue(page)
        vi.mocked(alertConfirmMulti).mockResolvedValue(-1)
        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')

        await clickAction(target, language.deleteAll)
        await expect.poll(() => alertConfirmMulti).toHaveBeenCalledOnce()
        await tick()

        expect(clearServerFetchLogs).not.toHaveBeenCalled()
        expect(alertConfirm).not.toHaveBeenCalled()
        expect(clearFetchLogs).not.toHaveBeenCalled()
        expect(getServerFetchLogs).toHaveBeenCalledOnce()
        expect(target.textContent).toContain('Visible model')
    })

    test('does not delete anything when final confirmation is cancelled', async () => {
        vi.mocked(getServerFetchLogs).mockResolvedValue(page)
        vi.mocked(alertConfirmMulti).mockResolvedValue(1)
        vi.mocked(alertConfirm).mockResolvedValue(false)
        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')

        await clickAction(target, language.deleteAll)
        await expect.poll(() => alertConfirm).toHaveBeenCalledOnce()
        await tick()

        expect(clearServerFetchLogs).not.toHaveBeenCalled()
        expect(clearFetchLogs).not.toHaveBeenCalled()
        expect(getServerFetchLogs).toHaveBeenCalledOnce()
        expect(target.textContent).toContain('Visible model')
    })

    test('ignores a detail response that arrives after a clear and reload', async () => {
        let resolveOldDetail!: (detail: FetchLog) => void
        const oldDetail = new Promise<FetchLog>(resolve => {
            resolveOldDetail = resolve
        })
        const evictedDetail: FetchLog = {
            ...page.content[0],
            body: '',
            header: '',
            response: '',
            payloadAvailable: false,
        }
        vi.mocked(getServerFetchLogs).mockResolvedValueOnce(page).mockResolvedValueOnce(page)
        vi.mocked(getServerFetchLogById).mockReturnValueOnce(oldDetail).mockResolvedValueOnce(evictedDetail)
        vi.mocked(alertConfirmMulti).mockResolvedValue(0)

        const target = await renderPanel()
        await expect.poll(() => target.textContent).toContain('Visible model')
        findRow(target, 'Visible model')!.click()
        await expect.poll(() => getServerFetchLogById).toHaveBeenCalledOnce()

        await clickAction(target, language.deleteAll)
        await expect.poll(() => getServerFetchLogs).toHaveBeenCalledTimes(2)

        findRow(target, 'Visible model')!.click()
        await expect.poll(() => target.textContent).toContain(language.requestDiagnostics.noRequestLogDesc)
        expect(getServerFetchLogById).toHaveBeenCalledTimes(2)

        resolveOldDetail({
            ...page.content[0],
            body: 'old request payload',
            header: 'old request headers',
            response: 'old response payload',
            payloadAvailable: true,
        })
        await oldDetail
        await tick()

        expect(target.textContent).toContain(language.requestDiagnostics.noRequestLogDesc)
        expect(target.textContent).not.toContain('old request payload')
        expect(target.textContent).not.toContain('old response payload')
        expect(target.textContent).not.toContain('old request headers')
    })
})

test('filters loaded request logs by result and provider-scoped model', async () => {
    const log = (id: string, success: boolean, provider: string, model: string) => ({
        id,
        success,
        provider,
        model,
        date: '2026-09-06',
        timestamp: 1788652800000,
        url: 'https://example.test/chat',
    })
    vi.mocked(getServerFetchLogs).mockResolvedValue({
        content: [
            log('ok-a', true, 'Alpha', 'alpha-model'),
            log('fail-a', false, 'Alpha', 'alpha-broken'),
            log('ok-b', true, 'Beta', 'beta-model'),
        ],
        total: 3,
        storage: defaultStorage,
    })
    const target = await renderPanel()
    await expect.poll(() => target.textContent).toContain('beta-model')
    Array.from(target.querySelectorAll('button'))
        .find(button => button.textContent?.includes(language.systemLogsFilters))!
        .click()
    await tick()
    const open = async (index: number) => {
        target
            .querySelectorAll('[data-slot="select-trigger"]')
            [index].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        await tick()
        return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
    }
    const choose = async (index: number, label: string) => {
        ;(await open(index))
            .find(option => option.textContent?.trim() === label)!
            .dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
        await tick()
    }

    await choose(0, language.requestLogsResultSuccess)
    await expect.poll(() => hasRow(target, 'alpha-broken')).toBe(false)

    await choose(1, 'Alpha')
    await expect.poll(() => hasRow(target, 'beta-model')).toBe(false)
    expect(hasRow(target, 'alpha-model')).toBe(true)
    const models = (await open(2)).map(option => option.textContent?.trim())
    expect(models).toContain('alpha-model')
    expect(models).not.toContain('beta-model')
})
